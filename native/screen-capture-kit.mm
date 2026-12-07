#import <CoreGraphics/CoreGraphics.h>
#import <CoreVideo/CoreVideo.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

#include <cmath>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <node_api.h>
#include <utility>
#include <unistd.h>

namespace {
constexpr uint64_t MaxPixels = 40'000'000;
constexpr size_t BytesPerPixel = 4;
constexpr napi_type_tag FilterTag{0x3d565a319dea4842, 0x8654b60f1a20ef1a};

struct Filter {
  SCContentFilter* content;
  SCStreamConfiguration* configuration;
};

struct Result {
  const char* error = nullptr;
  std::unique_ptr<Filter> filter;
  std::unique_ptr<uint8_t[]> pixels;
  uint32_t width = 0;
  uint32_t height = 0;

  size_t pixelBytes() const { return static_cast<size_t>(width) * height * BytesPerPixel; }
};

struct Pending {
  std::mutex mutex;
  napi_threadsafe_function callback = nullptr;
  napi_deferred deferred = nullptr;
};

using PendingPtr = std::shared_ptr<Pending>;

bool supported() {
  if (@available(macOS 14.0, *)) return true;
  return false;
}

bool readPositiveUint32(napi_env env, napi_value value, uint32_t* result) {
  double number;
  if (napi_get_value_double(env, value, &number) != napi_ok || !std::isfinite(number) ||
      number < 1 || number > std::numeric_limits<uint32_t>::max() || std::trunc(number) != number) {
    return false;
  }
  *result = static_cast<uint32_t>(number);
  return true;
}

void finalizeFilter(napi_env, void* data, void*) { delete static_cast<Filter*>(data); }

void finalizePending(napi_env, void* data, void*) {
  std::unique_ptr<PendingPtr> owner(static_cast<PendingPtr*>(data));
  // ScreenCaptureKit may finish after Node has closed its callback channel.
  std::lock_guard lock((*owner)->mutex);
  (*owner)->callback = nullptr;
}

void reject(napi_env env, napi_deferred deferred, const char* detail) {
  napi_value message;
  napi_value error;
  if (napi_create_string_utf8(env, detail, NAPI_AUTO_LENGTH, &message) == napi_ok &&
      napi_create_error(env, nullptr, message, &error) == napi_ok) {
    napi_reject_deferred(env, deferred, error);
  }
}

bool makeFilter(napi_env env, Result& result, napi_value* value) {
  if (napi_create_external(env, result.filter.get(), finalizeFilter, nullptr, value) != napi_ok) {
    return false;
  }
  result.filter.release();
  return napi_type_tag_object(env, *value, &FilterTag) == napi_ok;
}

bool makeFrame(napi_env env, const Result& result, napi_value* value) {
  napi_value pixels;
  napi_value width;
  napi_value height;
  return napi_create_object(env, value) == napi_ok &&
         napi_create_buffer_copy(env, result.pixelBytes(), result.pixels.get(), nullptr, &pixels) ==
             napi_ok &&
         napi_create_uint32(env, result.width, &width) == napi_ok &&
         napi_create_uint32(env, result.height, &height) == napi_ok &&
         napi_set_named_property(env, *value, "pixels", pixels) == napi_ok &&
         napi_set_named_property(env, *value, "width", width) == napi_ok &&
         napi_set_named_property(env, *value, "height", height) == napi_ok;
}

void completeOnNodeThread(napi_env env, napi_value, void* context, void* data) {
  std::unique_ptr<Result> result(static_cast<Result*>(data));
  // Node can drain the queue during shutdown without a JavaScript environment.
  if (!env) return;

  const auto deferred = static_cast<Pending*>(context)->deferred;
  if (!result || result->error) {
    reject(env, deferred, result ? result->error : "ScreenCaptureKit allocation failed");
    return;
  }

  napi_value value;
  bool created;
  if (result->filter) {
    created = makeFilter(env, *result, &value);
  } else if (result->pixels) {
    created = makeFrame(env, *result, &value);
  } else {
    // An absent app is a normal fallback, not a failure to capture.
    created = napi_get_null(env, &value) == napi_ok;
  }
  if (created) {
    napi_resolve_deferred(env, deferred, value);
  } else {
    reject(env, deferred, "Could not hand the ScreenCaptureKit result to Electron");
  }
}

PendingPtr createPromise(napi_env env, napi_value* promise) {
  PendingPtr pending;
  try {
    pending = std::make_shared<Pending>();
  } catch (const std::bad_alloc&) {
    napi_throw_error(env, nullptr, "Could not allocate a ScreenCaptureKit callback");
    return {};
  }
  if (napi_create_promise(env, &pending->deferred, promise) != napi_ok) return {};

  std::unique_ptr<PendingPtr> owner(new (std::nothrow) PendingPtr(pending));
  napi_value name;
  if (!owner ||
      napi_create_string_utf8(env, "Shiping ScreenCaptureKit", NAPI_AUTO_LENGTH, &name) != napi_ok ||
      napi_create_threadsafe_function(env, nullptr, nullptr, name, 0, 1, owner.get(),
                                      finalizePending, pending.get(), completeOnNodeThread,
                                      &pending->callback) != napi_ok) {
    reject(env, pending->deferred, "Could not initialize the ScreenCaptureKit callback");
    return {};
  }

  owner.release();
  // A delayed OS callback must not hold the app open after it quits.
  napi_unref_threadsafe_function(env, pending->callback);
  return pending;
}

void deliver(const PendingPtr& pending, std::unique_ptr<Result> result) {
  std::lock_guard lock(pending->mutex);
  const auto callback = std::exchange(pending->callback, nullptr);
  if (!callback) return;
  const auto status = napi_call_threadsafe_function(callback, result.get(), napi_tsfn_nonblocking);
  if (status == napi_ok) result.release();
  // Receiving napi_closing ends this thread's use of the callback.
  if (status != napi_closing) napi_release_threadsafe_function(callback, napi_tsfn_release);
}

napi_value preflight(napi_env env, napi_callback_info) {
  napi_value allowed;
  napi_get_boolean(env, supported() && CGPreflightScreenCaptureAccess(), &allowed);
  return allowed;
}

void prepareFilter(const PendingPtr& pending, SCShareableContent* content, NSError* error,
                   CGDirectDisplayID displayId, uint32_t width, uint32_t height) {
  std::unique_ptr<Result> result(new (std::nothrow) Result);
  if (result) {
    SCDisplay* selected = nil;
    for (SCDisplay* display in content.displays) {
      if (display.displayID == displayId) {
        selected = display;
        break;
      }
    }

    SCRunningApplication* ownApp = nil;
    const pid_t ownPid = getpid();
    for (SCRunningApplication* application in content.applications) {
      if (application.processID == ownPid) {
        ownApp = application;
        break;
      }
    }

    if (error || !selected) {
      result->error = "Could not identify the target display";
    } else if (ownApp) {
      // Exclude the application, including windows opened after it prepared the filter.
      SCContentFilter* filter = [[SCContentFilter alloc] initWithDisplay:selected
                                                  excludingApplications:@[ownApp]
                                                        exceptingWindows:@[]];
      SCStreamConfiguration* configuration = [[SCStreamConfiguration alloc] init];
      configuration.width = width;
      configuration.height = height;
      configuration.showsCursor = NO;
      configuration.capturesAudio = NO;
      configuration.pixelFormat = kCVPixelFormatType_32BGRA;
      configuration.colorSpaceName = kCGColorSpaceSRGB;
      if (filter && configuration) result->filter.reset(new (std::nothrow) Filter{filter, configuration});
      if (!result->filter) result->error = "Could not prepare the ScreenCaptureKit filter";
    }
    // If ScreenCaptureKit still omits the app, do not make an unfiltered capture.
  }
  deliver(pending, std::move(result));
}

napi_value prepare(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  uint32_t displayId;
  uint32_t width;
  uint32_t height;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 3 ||
      !readPositiveUint32(env, args[0], &displayId) || !readPositiveUint32(env, args[1], &width) ||
      !readPositiveUint32(env, args[2], &height) || static_cast<uint64_t>(width) * height > MaxPixels) {
    napi_throw_type_error(env, nullptr, "Expected a valid display ID and frame dimensions");
    return nullptr;
  }
  if (!supported() || !CGPreflightScreenCaptureAccess()) {
    napi_throw_error(env, nullptr, "ScreenCaptureKit is unavailable or screen access is not granted");
    return nullptr;
  }

  napi_value promise = nullptr;
  if (auto pending = createPromise(env, &promise)) {
    // Include off-screen windows so a hidden app can still be found by PID.
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO
        onScreenWindowsOnly:NO
        completionHandler:^(SCShareableContent* content, NSError* error) {
          prepareFilter(pending, content, error, displayId, width, height);
        }];
  }
  return promise;
}

void convertFrame(const PendingPtr& pending, CGImageRef image, NSError* error,
                  uint32_t width, uint32_t height) {
  std::unique_ptr<Result> result(new (std::nothrow) Result);
  if (result) {
    if (!image || error || CGImageGetWidth(image) != width || CGImageGetHeight(image) != height) {
      result->error = "ScreenCaptureKit returned an empty or unexpected frame";
    } else {
      result->width = width;
      result->height = height;
      result->pixels.reset(new (std::nothrow) uint8_t[result->pixelBytes()]);
      CGColorSpaceRef sRGB = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
      CGContextRef bitmap = nullptr;
      if (result->pixels && sRGB) {
        bitmap = CGBitmapContextCreate(result->pixels.get(), width, height, 8,
                                        static_cast<size_t>(width) * BytesPerPixel, sRGB,
                                        kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst);
      }
      if (sRGB) CGColorSpaceRelease(sRGB);
      if (bitmap) {
        CGContextSetBlendMode(bitmap, kCGBlendModeCopy);
        CGContextDrawImage(bitmap, CGRectMake(0, 0, width, height), image);
        CGContextRelease(bitmap);
      } else {
        result->error = "Could not convert the ScreenCaptureKit frame to sRGB BGRA";
      }
    }
  }
  deliver(pending, std::move(result));
}

napi_value capture(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  bool matches = false;
  void* pointer = nullptr;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1 ||
      napi_check_object_type_tag(env, args[0], &FilterTag, &matches) != napi_ok || !matches ||
      napi_get_value_external(env, args[0], &pointer) != napi_ok || !pointer) {
    napi_throw_type_error(env, nullptr, "Expected a prepared Shiping screen filter");
    return nullptr;
  }

  if (@available(macOS 14.0, *)) {
    if (CGPreflightScreenCaptureAccess()) {
      auto filter = static_cast<Filter*>(pointer);
      // Copy and retain both Objective-C objects independently of the JS handle.
      SCContentFilter* content = filter->content;
      SCStreamConfiguration* configuration = filter->configuration;
      napi_value promise = nullptr;
      if (auto pending = createPromise(env, &promise)) {
        [SCScreenshotManager captureImageWithFilter:content
            configuration:configuration
            completionHandler:^(CGImageRef image, NSError* error) {
              (void)content;
              convertFrame(pending, image, error, static_cast<uint32_t>(configuration.width),
                           static_cast<uint32_t>(configuration.height));
            }];
      }
      return promise;
    }
  }

  napi_throw_error(env, nullptr, "ScreenCaptureKit is unavailable or screen access is not granted");
  return nullptr;
}

napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor properties[] = {
      {"preflight", nullptr, preflight, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"prepare", nullptr, prepare, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"capture", nullptr, capture, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  return napi_define_properties(env, exports, 3, properties) == napi_ok ? exports : nullptr;
}
}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
