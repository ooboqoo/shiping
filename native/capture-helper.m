// 「增强截图」 on macOS: one frame of each display given, with nothing filtered out.
//
//   capture-helper <displayID>...
//
// Every other capture API (ScreenCaptureKit, CGDisplayCreateImage, CGWindowListCreateImage,
// screencapture, so desktopCapturer too) leaves out windows whose sharingType is none.
// AVCaptureScreenInput takes the display as composited. It has no JS binding, hence this helper;
// see src/main/enhanced-capture.ts.
//
// stdout: per display, in the order given, three little-endian uint32 (display ID, width,
// height in pixels), then width * height * 4 bytes of sRGB BGRA. All displays or none: on any
// failure it exits non-zero, the reason on stderr.
#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>

static const int64_t kTimeoutSeconds = 3;

static void fail(NSString *reason) {
  fprintf(stderr, "%s\n", reason.UTF8String);
  exit(1);
}

@interface Grabber : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
@property(nonatomic, readonly) CGDirectDisplayID displayID;
@property(nonatomic, readonly) size_t width;
@property(nonatomic, readonly) size_t height;
@property(nonatomic, readonly) NSMutableData *pixels;
@end

@implementation Grabber {
  AVCaptureSession *_session;
  dispatch_group_t _group;
}

- (instancetype)initWithDisplay:(CGDirectDisplayID)displayID group:(dispatch_group_t)group {
  if (!(self = [super init])) return nil;
  _displayID = displayID;
  _group = group;
  _session = [[AVCaptureSession alloc] init];

  AVCaptureScreenInput *input = [[AVCaptureScreenInput alloc] initWithDisplayID:displayID];
  if (!input || ![_session canAddInput:input]) return nil;
  input.capturesCursor = NO;
  input.capturesMouseClicks = NO;
  input.minFrameDuration = CMTimeMake(1, 60);
  [_session addInput:input];

  AVCaptureVideoDataOutput *output = [[AVCaptureVideoDataOutput alloc] init];
  output.videoSettings = @{(id)kCVPixelBufferPixelFormatTypeKey : @(kCVPixelFormatType_32BGRA)};
  if (![_session canAddOutput:output]) return nil;
  [_session addOutput:output];
  [output setSampleBufferDelegate:self queue:dispatch_queue_create("frames", DISPATCH_QUEUE_SERIAL)];
  return self;
}

- (void)start {
  dispatch_group_enter(_group);
  // Blocks until the session runs
  [_session startRunning];
}

- (void)captureOutput:(AVCaptureOutput *)output
    didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer
           fromConnection:(AVCaptureConnection *)connection {
  CVImageBufferRef buffer = CMSampleBufferGetImageBuffer(sampleBuffer);
  if (_pixels || !buffer) return;

  _width = CVPixelBufferGetWidth(buffer);
  _height = CVPixelBufferGetHeight(buffer);
  NSMutableData *pixels = [NSMutableData dataWithLength:_width * _height * 4];
  // The frame is in the display's own color space
  CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  [[CIContext context] render:[CIImage imageWithCVImageBuffer:buffer]
                     toBitmap:pixels.mutableBytes
                     rowBytes:_width * 4
                       bounds:CGRectMake(0, 0, _width, _height)
                       format:kCIFormatBGRA8
                   colorSpace:srgb];
  CGColorSpaceRelease(srgb);
  _pixels = pixels;
  dispatch_group_leave(_group);
}

@end

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc < 2) fail(@"usage: capture-helper <displayID>...");
    // Never prompts: asking for the permission stays with the app's ordinary capture
    if (!CGPreflightScreenCaptureAccess()) fail(@"no screen recording permission");

    dispatch_group_t group = dispatch_group_create();
    NSMutableArray<Grabber *> *grabbers = [NSMutableArray array];
    for (int i = 1; i < argc; i++) {
      CGDirectDisplayID displayID = (CGDirectDisplayID)strtoul(argv[i], NULL, 10);
      Grabber *grabber = [[Grabber alloc] initWithDisplay:displayID group:group];
      if (!grabber) fail([NSString stringWithFormat:@"cannot capture display %s", argv[i]]);
      [grabbers addObject:grabber];
    }
    for (Grabber *grabber in grabbers) [grabber start];

    if (dispatch_group_wait(group, dispatch_time(DISPATCH_TIME_NOW, kTimeoutSeconds * NSEC_PER_SEC))) {
      fail(@"timed out waiting for a frame");
    }
    for (Grabber *grabber in grabbers) {
      uint32_t header[3] = {grabber.displayID, (uint32_t)grabber.width, (uint32_t)grabber.height};
      if (fwrite(header, sizeof(header), 1, stdout) != 1 ||
          fwrite(grabber.pixels.bytes, grabber.pixels.length, 1, stdout) != 1) {
        fail(@"cannot write the frame");
      }
    }
    fflush(stdout);
    // Not a return: tearing the sessions down takes longer than the capture
    _exit(0);
  }
}
