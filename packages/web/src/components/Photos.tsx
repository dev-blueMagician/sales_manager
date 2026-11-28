/**
 * Photos (FR-G12): picked from a file or taken with the webcam, then shrunk in the browser to at most 1600 pixels,
 * with a 320-pixel thumbnail, before they are uploaded. The webcam needs a secure page, which the main PC's own
 * browser always is (FR-D8).
 */
import { CameraOutlined, UploadOutlined } from '@ant-design/icons';
import { Button, Modal, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotify } from '../notify';

export interface ShrunkPhoto {
  /** JPEG, as base64. */
  image: string;
  thumbnail: string;
}

function toJpeg(source: CanvasImageSource, width: number, height: number, max: number, quality: number): string {
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot shrink photos.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality).replace(/^data:image\/jpeg;base64,/, '');
}

export async function shrinkPhoto(file: Blob): Promise<ShrunkPhoto> {
  const bitmap = await createImageBitmap(file);
  try {
    return {
      image: toJpeg(bitmap, bitmap.width, bitmap.height, 1600, 0.85),
      thumbnail: toJpeg(bitmap, bitmap.width, bitmap.height, 320, 0.8),
    };
  } finally {
    bitmap.close();
  }
}

const webcamAvailable = () => window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function';

/** "Choose photo" and, where the browser allows it, "Take photo". */
export function PhotoButtons({ onPhoto, disabled }: { onPhoto: (photo: ShrunkPhoto) => Promise<unknown>; disabled?: boolean }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);

  async function use(file: Blob) {
    setBusy(true);
    try {
      await onPhoto(await shrinkPhoto(file));
    } catch (error) {
      notify.error(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Space wrap>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={t('photos.choose')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void use(file);
        }}
      />
      <Button icon={<UploadOutlined />} loading={busy} disabled={disabled} onClick={() => input.current?.click()}>
        {t('photos.choose')}
      </Button>
      {webcamAvailable() && (
        <Button icon={<CameraOutlined />} disabled={disabled || busy} onClick={() => setCamera(true)}>
          {t('photos.take')}
        </Button>
      )}
      {camera && (
        <WebcamDialog
          onClose={() => setCamera(false)}
          onCapture={(blob) => {
            setCamera(false);
            void use(blob);
          }}
        />
      )}
    </Space>
  );
}

function WebcamDialog({ onCapture, onClose }: { onCapture: (blob: Blob) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        if (video.current) {
          video.current.srcObject = media;
          void video.current.play();
        }
      })
      .catch(() => setError(t('photos.noCamera')));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [t]);

  function capture() {
    const element = video.current;
    if (!element || !element.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    canvas.getContext('2d')?.drawImage(element, 0, 0);
    canvas.toBlob((blob) => blob && onCapture(blob), 'image/jpeg', 0.92);
  }

  return (
    <Modal open title={t('photos.take')} onCancel={onClose} onOk={capture} okText={t('photos.capture')} okButtonProps={{ disabled: !ready }} width={720}>
      {error ? (
        <Typography.Text type="danger">{error}</Typography.Text>
      ) : (
        <video ref={video} className="webcam-video" muted playsInline onLoadedMetadata={() => setReady(true)} />
      )}
    </Modal>
  );
}
