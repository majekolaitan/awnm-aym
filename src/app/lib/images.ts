import { MAX_FLYER_BYTES, MAX_FLYER_DIMENSION, MAX_RECEIPT_IMAGE_BYTES } from '@shared/constants';
import { formatDateTime } from '@shared/format';
import type { TicketSummary } from '@shared/types';
import { drawQrToCanvas } from './qr';

async function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}

async function compressToJpeg(
  file: File,
  maxDimension: number,
  maxBytes: number,
): Promise<Blob> {
  const img = await loadImageFromFile(file);
  let width = img.naturalWidth;
  let height = img.naturalHeight;

  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.85;
  while (quality >= 0.35) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
    );
    if (blob && blob.size <= maxBytes) return blob;
    quality -= 0.1;
  }

  // Scale down further if still over maxBytes
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = Math.max(1, Math.round(width * 0.7));
  smallCanvas.height = Math.max(1, Math.round(height * 0.7));
  const sCtx = smallCanvas.getContext('2d');
  if (!sCtx) throw new Error('Canvas unavailable.');
  sCtx.fillStyle = '#FFFFFF';
  sCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
  sCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);

  const finalBlob = await new Promise<Blob | null>((resolve) =>
    smallCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.6),
  );
  if (!finalBlob || finalBlob.size > maxBytes) {
    throw new Error(`Could not compress image under ${Math.round(maxBytes / 1024)} KB.`);
  }
  return finalBlob;
}

export function compressFlyer(file: File): Promise<Blob> {
  return compressToJpeg(file, MAX_FLYER_DIMENSION, MAX_FLYER_BYTES);
}

export function compressReceiptImage(file: File): Promise<Blob> {
  return compressToJpeg(file, MAX_FLYER_DIMENSION, MAX_RECEIPT_IMAGE_BYTES);
}

/**
 * Always renders ticket PNG in light theme with crisp black-on-white QR code
 * and 4-module quiet zone (Styling Guide §7).
 */
export async function downloadTicketAsImage(
  ticket: TicketSummary,
  qrUrl: string,
): Promise<void> {
  const width = 720;
  const maxTextWidth = width - 160;
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) return;

  // Wrap title up to 2 lines using actual rendered width before sizing the card
  measureCtx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  const words = ticket.eventTitle.split(/\s+/).filter(Boolean);
  const titleLines: string[] = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const test = line ? `${line} ${word}` : word;
    if (measureCtx.measureText(test).width > maxTextWidth && line) {
      titleLines.push(line);
      const remaining = words.slice(i).join(' ');
      if (measureCtx.measureText(remaining).width > maxTextWidth) {
        let truncated = remaining;
        while (truncated.length > 1 && measureCtx.measureText(`${truncated}…`).width > maxTextWidth) {
          truncated = truncated.slice(0, -1).trimEnd();
        }
        titleLines.push(`${truncated}…`);
      } else {
        titleLines.push(remaining);
      }
      line = '';
      break;
    }
    line = test;
  }
  if (line) {
    titleLines.push(line);
  }

  const extraOffset = titleLines.length > 1 ? 40 : 0;
  const height = 980 + extraOffset;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Light background
  ctx.fillStyle = '#F4F6FA';
  ctx.fillRect(0, 0, width, height);

  // Card
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#D5DBE7';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(40, 40, width - 80, height - 80, 24);
  ctx.fill();
  ctx.stroke();

  // Top navy & gold bar
  ctx.fillStyle = '#14376B';
  ctx.beginPath();
  ctx.roundRect(40, 40, width - 80, 16, [24, 24, 0, 0]);
  ctx.fill();
  ctx.fillStyle = '#F5B82E';
  ctx.fillRect(40, 56, width - 80, 6);

  // Title & details
  ctx.fillStyle = '#131A2A';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  let y = 126;
  for (const tl of titleLines) {
    ctx.fillText(tl, 80, y);
    y += 40;
  }

  ctx.fillStyle = '#4A5468';
  ctx.font = '24px system-ui, -apple-system, sans-serif';
  ctx.fillText(formatDateTime(ticket.startAt, 'Africa/Lagos', !ticket.allDay), 80, y + 12);
  ctx.fillText(ticket.venue || ticket.town || 'Online', 80, y + 48);
  ctx.fillText(ticket.unitName, 80, y + 84);

  // Tear line
  const tearY = 292 + extraOffset;
  ctx.strokeStyle = '#D5DBE7';
  ctx.setLineDash([12, 10]);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(68, tearY);
  ctx.lineTo(width - 68, tearY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Hidden or unconfirmed warning band
  let qrY = tearY + 48;
  const isUnconfirmed =
    !ticket.attendeeCancelledAt &&
    (ticket.status === 'pending_payment' || ticket.status === 'proof_submitted');
  if (ticket.eventStatus === 'hidden') {
    ctx.fillStyle = '#FFF0DC';
    ctx.fillRect(80, tearY + 26, width - 160, 54);
    ctx.fillStyle = '#854708';
    ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Event hidden', width / 2, tearY + 61);
    ctx.textAlign = 'left';
    qrY = tearY + 106;
  } else if (isUnconfirmed) {
    ctx.fillStyle = '#FFF0DC';
    ctx.fillRect(80, tearY + 26, width - 160, 54);
    ctx.fillStyle = '#854708';
    ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NOT YET CONFIRMED', width / 2, tearY + 61);
    ctx.textAlign = 'left';
    qrY = tearY + 106;
  }

  // QR code (always black on white with 4-module quiet zone)
  const qrCanvas = document.createElement('canvas');
  drawQrToCanvas(qrCanvas, qrUrl, 340);
  ctx.drawImage(qrCanvas, (width - 340) / 2, qrY);

  // Code & attendee name
  ctx.textAlign = 'center';
  ctx.fillStyle = '#131A2A';
  ctx.font = 'bold 34px ui-monospace, SF Mono, Menlo, monospace';
  ctx.fillText(ticket.number, width / 2, qrY + 392);

  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(ticket.attendeeName, width / 2, qrY + 440);

  const effectiveStatus = ticket.attendeeCancelledAt ? 'cancelled' : ticket.status;
  const statusText = effectiveStatus.replace('_', ' ').toUpperCase();
  ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
  ctx.fillStyle =
    effectiveStatus === 'confirmed'
      ? '#146C37'
      : effectiveStatus === 'cancelled'
        ? '#B3261E'
        : '#854708';
  ctx.fillText(statusText, width / 2, qrY + 482);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png'),
  );
  if (!blob) return;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ticket-${ticket.number}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
