import { env, pipeline } from '@huggingface/transformers';

// Always fetch quantized ONNX models from Hugging Face Hub and cache them locally in browser Cache API.
env.allowLocalModels = false;
env.useBrowserCache = true;

type WhisperWorkerRequest =
  | {
      type: 'TRANSCRIBE';
      requestId: string;
      modelId: string;
      audio: Float32Array;
      language: string;
    };

type AsrCallable = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{
  text?: string;
  chunks?: Array<{ timestamp: [number, number | null]; text: string }>;
}>;

let cachedModelId: string | null = null;
let cachedDevice: 'webgpu' | 'wasm' | null = null;
let cachedTranscriber: AsrCallable | null = null;

async function detectWebGpu(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav?.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function getOrLoadTranscriber(
  modelId: string,
  requestId: string
): Promise<{ transcriber: AsrCallable; device: 'webgpu' | 'wasm' }> {
  if (cachedTranscriber && cachedModelId === modelId && cachedDevice) {
    return { transcriber: cachedTranscriber, device: cachedDevice };
  }

  // Release any previous model reference before loading a different model size.
  cachedTranscriber = null;
  cachedModelId = null;
  cachedDevice = null;

  const progressCallback = (info: Record<string, unknown>) => {
    self.postMessage({
      type: 'PROGRESS',
      requestId,
      status: typeof info.status === 'string' ? info.status : 'progress',
      file: typeof info.file === 'string' ? info.file : undefined,
      progress: typeof info.progress === 'number' ? info.progress : undefined,
      loaded: typeof info.loaded === 'number' ? info.loaded : undefined,
      total: typeof info.total === 'number' ? info.total : undefined,
    });
  };

  const preferWebGpu = await detectWebGpu();

  if (preferWebGpu) {
    try {
      self.postMessage({
        type: 'STAGE',
        requestId,
        stage: 'loading_model',
        device: 'webgpu',
      });

      const asr = (await pipeline('automatic-speech-recognition', modelId, {
        device: 'webgpu',
        dtype: {
          encoder_model: 'fp32',
          decoder_model_merged: 'q4',
        },
        progress_callback: progressCallback,
      })) as unknown as AsrCallable;

      cachedTranscriber = asr;
      cachedModelId = modelId;
      cachedDevice = 'webgpu';
      return { transcriber: asr, device: 'webgpu' };
    } catch {
      // Linux Mesa/Vulkan drivers occasionally reject WebGPU shaders; fall back cleanly to WASM CPU.
      self.postMessage({
        type: 'STAGE',
        requestId,
        stage: 'fallback_wasm',
        device: 'wasm',
      });
    }
  }

  self.postMessage({
    type: 'STAGE',
    requestId,
    stage: 'loading_model',
    device: 'wasm',
  });

  const asr = (await pipeline('automatic-speech-recognition', modelId, {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: progressCallback,
  })) as unknown as AsrCallable;

  cachedTranscriber = asr;
  cachedModelId = modelId;
  cachedDevice = 'wasm';
  return { transcriber: asr, device: 'wasm' };
}

self.addEventListener('message', async (event: MessageEvent<WhisperWorkerRequest>) => {
  const message = event.data;
  if (!message || message.type !== 'TRANSCRIBE') return;

  const { requestId, modelId, audio, language } = message;

  try {
    const { transcriber, device } = await getOrLoadTranscriber(modelId, requestId);

    self.postMessage({
      type: 'STAGE',
      requestId,
      stage: 'transcribing',
      device,
    });

    const output = await transcriber(audio, {
      language,
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
    });

    self.postMessage({
      type: 'COMPLETE',
      requestId,
      device,
      text: output?.text ?? '',
      chunks: Array.isArray(output?.chunks) ? output.chunks : [],
    });
  } catch (err) {
    self.postMessage({
      type: 'ERROR',
      requestId,
      error:
        err instanceof Error
          ? err.message
          : 'اجرای مدل Whisper در مرورگر با خطا مواجه شد.',
    });
  }
});
