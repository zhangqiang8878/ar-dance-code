// Composite the camera and 3D layer in the same frame, before WebGL clears its
// drawing buffer. Only page-rendered modes have access to camera pixels.
function compose(engine, ctx) {
  const { width, height } = ctx.canvas;
  const video = engine.videoEl;
  const vw = video?.videoWidth, vh = video?.videoHeight;
  if (vw && vh && video.readyState >= 2 && video.srcObject) {
    const scale = Math.max(width / vw, height / vh);
    ctx.save();
    if (engine.facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, (width - vw * scale) / 2, (height - vh * scale) / 2, vw * scale, vh * scale);
    ctx.restore();
  } else {
    const grad = ctx.createRadialGradient(width / 2, height * 0.35, 0, width / 2, height / 2, height * 0.75);
    grad.addColorStop(0, '#352057');
    grad.addColorStop(1, '#080614');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(engine.renderer.domElement, 0, 0, width, height);
}

function target(engine, limit = Infinity) {
  const source = engine.renderer.domElement;
  const scale = Math.min(1, limit / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(source.width * scale / 2) * 2);
  canvas.height = Math.max(2, Math.round(source.height * scale / 2) * 2);
  return canvas.getContext('2d');
}

export function takePhoto(engine) {
  if (!engine.isActive) return null;
  const ctx = target(engine);
  engine.renderer.render(engine.scene, engine.camera);
  compose(engine, ctx);
  return ctx.canvas.toDataURL('image/png');
}

export function recordClip(engine, finish) {
  const ctx = target(engine, 1280);
  const stream = ctx.canvas.captureStream(24);
  const release = () => stream.getTracks().forEach(track => track.stop());
  const chunks = [];
  let timer, last = 0, done = false;
  function complete(blob) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    engine.captureFrame = null;
    release();
    finish(blob);
  }
  try {
    const mimeType = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm']
      .find(type => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onerror = () => complete(null);
    recorder.onstop = () => complete(chunks.length
      ? new Blob(chunks, { type: chunks[0].type || recorder.mimeType }) : null);
    engine.captureFrame = () => {
      if (performance.now() - last < 1000 / 30) return;
      last = performance.now();
      compose(engine, ctx);
    };
    recorder.start();
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    timer = setTimeout(stop, 15000);
    return stop;
  } catch (error) {
    release();
    engine.captureFrame = null;
    throw error;
  }
}
