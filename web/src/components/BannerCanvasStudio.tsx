import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useBrand } from '../lib/brand';
import { errMsg, supabase } from '../lib/supabase';
import {
  LIBRARY_TEXT, PHOTO_FETCH_TIMEOUT_MS, PHOTO_LIBRARY_BUCKET, PHOTO_LIBRARY_LIMIT,
  PHOTO_LIBRARY_URL_TTL_SECONDS, joinSignedUrls, libraryStatus, resolveDownloadedPhotoMime, sniffPhotoMime, selectErrorMessage,
  validatePhotoFile, type LibraryAsset, type LibraryPhoto,
} from '../lib/photoLibrary';
import { BannerDesignLibrary } from './BannerDesignLibrary';
import './BannerCanvasStudio.css';

type Layer = {
  id: string;
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  color: string;
  weight: number;
  align: CanvasTextAlign;
  visible: boolean;
  background?: string;
};

type Concept = { id: string; name: string; background: string; accent: string; ink: string; title: string; slogan: string };
type Palette = { background: string; accent: string; ink: string };
const paletteFor = (concept: Concept): Palette => ({ background: concept.background, accent: concept.accent, ink: concept.ink });
const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

const W = 1200;
const H = 750;
const CONCEPTS: Concept[] = [
  { id: 'navy', name: 'Navy doanh nghiệp', background: '#102b4e', accent: '#66d9ef', ink: '#ffffff', title: 'VỮNG TAY LÁI', slogan: 'Trọn vẹn mọi hành trình' },
  { id: 'white', name: 'Trắng xanh hiện đại', background: '#edf6ff', accent: '#1264a3', ink: '#102a43', title: 'KẾT NỐI HÀNH TRÌNH', slogan: 'An tâm trên từng chuyến đi' },
  { id: 'gold', name: 'Đêm sang trọng', background: '#171c27', accent: '#e2c17c', ink: '#fffaf0', title: 'ĐỒNG HÀNH TIN CẬY', slogan: 'Tận tâm trong từng trải nghiệm' },
];

function makeLayers(concept: Concept, brandName: string): Layer[] {
  return [
    { id: 'title', text: concept.title, x: 72, y: 250, width: 850, fontSize: 76, color: concept.ink, weight: 800, align: 'left', visible: true },
    { id: 'slogan', text: concept.slogan, x: 76, y: 365, width: 780, fontSize: 38, color: concept.accent, weight: 600, align: 'left', visible: true },
    { id: 'brand', text: brandName || 'TÊN NHÀ XE', x: 76, y: 650, width: 760, fontSize: 30, color: concept.ink, weight: 700, align: 'left', visible: true },
  ];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function layoutLayerText(ctx: CanvasRenderingContext2D, layer: Layer) {
  const lineHeight = layer.fontSize * 1.2;
  const lines: string[] = [];
  for (const paragraph of layer.text.split(/\r?\n/)) {
    if (!paragraph.trim()) { lines.push(''); continue; }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? line + ' ' + word : word;
      if (line && ctx.measureText(candidate).width > layer.width) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    lines.push(line);
  }
  return { lines, lineHeight, height: Math.max(lineHeight, lines.length * lineHeight) };
}

export function BannerCanvasStudio({ tenantId }: { tenantId: string }) {
  const brand = useBrand();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [conceptId, setConceptId] = useState('navy');
  const concept = CONCEPTS.find((item) => item.id === conceptId) ?? CONCEPTS[0];
  const [paletteColors, setPaletteColors] = useState<Palette>(() => paletteFor(CONCEPTS[0]));
  const [layers, setLayers] = useState<Layer[]>(() => makeLayers(CONCEPTS[0], ''));
  const [selectedId, setSelectedId] = useState('title');
  const [mobilePanel, setMobilePanel] = useState<'layers' | 'design' | 'ai'>('layers');
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; resize: boolean; startX: number; startWidth: number } | null>(null);
  const [message, setMessage] = useState('');
  const [paletteBusy, setPaletteBusy] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('Thiết kế banner quảng bá dịch vụ vận tải hành khách, phong cách cao cấp, hiện đại.');
  const [aiBusy, setAiBusy] = useState(false);
  const [vehiclePhoto, setVehiclePhoto] = useState<HTMLImageElement | null>(null);
  const [aiBackground, setAiBackground] = useState<HTMLImageElement | null>(null);
  const [vehiclePhotoBlob, setVehiclePhotoBlob] = useState<Blob | null>(null);
  const [aiBackgroundBlob, setAiBackgroundBlob] = useState<Blob | null>(null);
  const photoPicker = useRef<HTMLInputElement>(null);
  const [photoLibraryOpen, setPhotoLibraryOpen] = useState(false);
  const [photoLibraryLoading, setPhotoLibraryLoading] = useState(false);
  const [photoSelectingId, setPhotoSelectingId] = useState<string | null>(null);
  const [photoLibraryAssets, setPhotoLibraryAssets] = useState<LibraryPhoto[]>([]);

  useEffect(() => {
    if (!brand?.logo) { setLogo(null); return; }
    let alive = true;
    void loadImage(brand.logo).then((img) => { if (alive) setLogo(img); }).catch(() => { if (alive) setLogo(null); });
    return () => { alive = false; };
  }, [brand?.logo]);

  useEffect(() => {
    setLayers((current) => current.map((layer) => layer.id === 'brand' && layer.text === 'TÊN NHÀ XE'
      ? { ...layer, text: brand?.name || 'TÊN NHÀ XE' } : layer));
  }, [brand?.name]);

  useEffect(() => {
    let alive = true;
    async function loadTenantPalette() {
      const { data, error } = await supabase.from('tenant_settings').select('value')
        .eq('tenant_id', tenantId).eq('key', 'creative.palette').maybeSingle();
      if (!alive) return;
      if (error) { setMessage('Không tải được bảng màu nhà xe: ' + errMsg(error)); return; }
      const value = data?.value as Partial<Palette> | null;
      if (value && isHexColor(value.background) && isHexColor(value.accent) && isHexColor(value.ink)) {
        const savedPalette = { background: value.background, accent: value.accent, ink: value.ink };
        setPaletteColors(savedPalette);
        // Keep the base text layers in sync with the tenant's saved default palette.
        setLayers((current) => current.map((layer) => layer.id === 'slogan'
          ? { ...layer, color: savedPalette.accent }
          : ['title', 'brand'].includes(layer.id) ? { ...layer, color: savedPalette.ink } : layer));
      }
    }
    if (tenantId) void loadTenantPalette();
    return () => { alive = false; };
  }, [tenantId]);

  async function saveTenantPalette() {
    if (!tenantId || paletteBusy) return;
    setPaletteBusy(true);
    try {
      const { error } = await supabase.from('tenant_settings').upsert({
        tenant_id: tenantId, key: 'creative.palette', value: paletteColors,
      }, { onConflict: 'tenant_id,key' });
      if (error) throw error;
      setMessage('Đã lưu bảng màu mặc định cho nhà xe này.');
    } catch (error) {
      setMessage('Không lưu được bảng màu: ' + errMsg(error));
    } finally {
      setPaletteBusy(false);
    }
  }

  const draw = useCallback((includeSelection = true) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    ctx.fillStyle = paletteColors.background;
    ctx.fillRect(0, 0, W, H);
    // Phông nền AI được dùng làm lớp nền; ảnh xe thật luôn được vẽ riêng phía trên.
    if (aiBackground) {
      const scale = Math.max(W / aiBackground.width, H / aiBackground.height);
      const dw = aiBackground.width * scale, dh = aiBackground.height * scale;
      ctx.drawImage(aiBackground, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    ctx.fillStyle = paletteColors.accent;
    ctx.fillRect(0, 0, 14, H);
    ctx.globalAlpha = 0.12;
    ctx.beginPath(); ctx.arc(1040, 150, 330, 0, Math.PI * 2); ctx.fillStyle = paletteColors.accent; ctx.fill();
    ctx.globalAlpha = 1;
    // Ảnh xe thật được đặt nguyên bản trong khung; không chỉnh màu sơn, logo, biển số hay chi tiết nhận diện.
    if (vehiclePhoto) {
      const maxW = 450, maxH = 390;
      const scale = Math.min(maxW / vehiclePhoto.width, maxH / vehiclePhoto.height);
      const dw = vehiclePhoto.width * scale, dh = vehiclePhoto.height * scale;
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.96;
      ctx.beginPath(); ctx.roundRect(700, 205, 450, 410, 22); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.drawImage(vehiclePhoto, 700 + (maxW - dw) / 2, 215 + (maxH - dh) / 2, dw, dh);
      ctx.restore();
    }
    if (logo) {
      const scale = Math.min(120 / logo.width, 120 / logo.height);
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(72, 60, 132, 132, 20); ctx.fill();
      ctx.drawImage(logo, 78 + (120 - logo.width * scale) / 2, 66 + (120 - logo.height * scale) / 2, logo.width * scale, logo.height * scale);
    }
    ctx.font = '600 22px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillStyle = paletteColors.accent;
    ctx.fillText('TMS  /  CREATIVE STUDIO', 235, 105);
    for (const layer of layers) {
      if (!layer.visible) continue;
      ctx.font = layer.weight + ' ' + layer.fontSize + 'px "Be Vietnam Pro", Arial, sans-serif';
      ctx.textAlign = layer.align;
      ctx.textBaseline = 'top';
      const layout = layoutLayerText(ctx, layer);
      if (layer.background) {
        ctx.fillStyle = layer.background;
        ctx.beginPath();
        ctx.roundRect(layer.x - 16, layer.y - 12, layer.width + 32, layout.height + 24, 16);
        ctx.fill();
      }
      ctx.fillStyle = layer.color;
      layout.lines.forEach((line, index) => {
        if (line) ctx.fillText(line, layer.x, layer.y + index * layout.lineHeight);
      });
      if (includeSelection && layer.id === selectedId) {
        const boxW = layer.width;
        ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3; ctx.setLineDash([10, 7]);
        ctx.strokeRect(layer.x - 8, layer.y - 8, boxW + 16, layout.height + 16);
        ctx.setLineDash([]); ctx.fillStyle = '#38bdf8';
        ctx.fillRect(layer.x + boxW, layer.y + layout.height, 18, 18);
      }
    }
    ctx.textAlign = 'left';
  }, [concept, layers, logo, vehiclePhoto, aiBackground, selectedId, paletteColors]);

  useEffect(() => { draw(); }, [draw]);

  const selected = layers.find((layer) => layer.id === selectedId) ?? null;

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * W / rect.width, y: (event.clientY - rect.top) * H / rect.height };
  }

  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    const p = point(event);
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    for (const layer of [...layers].reverse()) {
      if (!layer.visible) continue;
      ctx.font = layer.weight + ' ' + layer.fontSize + 'px "Be Vietnam Pro", Arial, sans-serif';
      const width = layer.width;
      const height = layoutLayerText(ctx, layer).height + 16;
      if (p.x >= layer.x - 8 && p.x <= layer.x + width + 10 && p.y >= layer.y - 8 && p.y <= layer.y + height) {
        setSelectedId(layer.id);
        setDrag({ id: layer.id, dx: p.x - layer.x, dy: p.y - layer.y, resize: p.x >= layer.x + width - 24 && p.y >= layer.y + height - 24, startX: p.x, startWidth: layer.width });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }
    setSelectedId('');
  }

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag) return;
    const p = point(event);
    setLayers((items) => items.map((layer) => layer.id !== drag.id ? layer : drag.resize
      ? { ...layer, width: Math.max(180, Math.min(1100, drag.startWidth + p.x - drag.startX)) }
      : { ...layer, x: Math.max(12, Math.min(W - 80, p.x - drag.dx)), y: Math.max(12, Math.min(H - 60, p.y - drag.dy)) }));
  }

  async function snapshot() {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    // Selection handles are editor-only and must never be baked into exported/saved artwork.
    draw(false);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    draw();
    return png;
  }

  async function getSnapshot() {
    const png = await snapshot();
    if (!png) return null;
    return {
      title: layers.find((item) => item.id === 'title')?.text || brand?.name || 'Thiết kế Canvas',
      template: 'canvas-' + concept.id,
      palette: CONCEPTS.findIndex((item) => item.id === concept.id),
      design: { editor: 'canvas-v1', conceptId, paletteColors, layers },
      assets: {
        ...(vehiclePhotoBlob ? { vehiclePhoto: vehiclePhotoBlob } : {}),
        ...(aiBackgroundBlob ? { aiBackground: aiBackgroundBlob } : {}),
      },
      png,
    };
  }
  async function loadSaved(value: Record<string, unknown>) {
    if (value.editor !== 'canvas-v1' || !Array.isArray(value.layers)) {
      setMessage('Thiết kế này thuộc chế độ cũ. Hãy mở bằng Banner Designer cổ điển.');
      return;
    }
    const nextConcept = CONCEPTS.find((item) => item.id === value.conceptId);
    if (nextConcept) setConceptId(nextConcept.id);
    const savedPalette = value.paletteColors as Partial<Palette> | undefined;
    if (savedPalette && isHexColor(savedPalette.background) && isHexColor(savedPalette.accent) && isHexColor(savedPalette.ink)) {
      setPaletteColors({ background: savedPalette.background, accent: savedPalette.accent, ink: savedPalette.ink });
    } else if (nextConcept) setPaletteColors(paletteFor(nextConcept));
    const assets = value.creativeAssets && typeof value.creativeAssets === 'object'
      ? value.creativeAssets as Record<string, unknown> : {};
    for (const key of ['vehiclePhoto', 'aiBackground'] as const) {
      const path = assets[key];
      if (typeof path !== 'string') {
        if (key === 'vehiclePhoto') { setVehiclePhoto(null); setVehiclePhotoBlob(null); }
        else { setAiBackground(null); setAiBackgroundBlob(null); }
        continue;
      }
      const signed = await supabase.storage.from('banner-designs').createSignedUrl(path, 3600);
      if (signed.error || !signed.data?.signedUrl) throw signed.error ?? new Error('Không mở được ảnh của thiết kế đã lưu.');
      const image = await loadImage(signed.data.signedUrl);
      const assetBlob = await (await fetch(signed.data.signedUrl)).blob();
      if (key === 'vehiclePhoto') { setVehiclePhoto(image); setVehiclePhotoBlob(assetBlob); }
      else { setAiBackground(image); setAiBackgroundBlob(assetBlob); }
    }
    setLayers(value.layers as Layer[]);
    setSelectedId((value.layers as Layer[])[0]?.id ?? '');
    setMessage('Đã mở thiết kế Canvas để chỉnh sửa.');
  }

  async function createAiConcept() {
    if (aiBusy || !aiPrompt.trim()) return;
    setAiBusy(true);
    setMessage('AI đang nghiên cứu yêu cầu và viết nội dung thiết kế…');
    try {
      const prompt = [
        'Hãy đóng vai giám đốc sáng tạo chuyên thiết kế quảng cáo cho doanh nghiệp vận tải Việt Nam.',
        'Tạo nội dung banner bằng tiếng Việt, ngắn gọn, sang trọng, không bịa giá vé, tuyến, hotline hoặc cam kết.',
        'Chỉ trả về JSON hợp lệ, không markdown, theo cấu trúc {"title":"...","slogan":"...","support":"...","cta":"..."}.',
        'Tiêu đề tối đa 8 từ; slogan tối đa 14 từ; support tối đa 18 từ; CTA tối đa 5 từ.',
        'Tên nhà xe: ' + (brand?.name || 'Nhà xe') + '.',
        'Yêu cầu: ' + aiPrompt.trim(),
      ].join('\\n');
      const { data, error } = await supabase.functions.invoke('ai-chat', {
        body: { model: 'gemini', mode: 'chat', message: prompt, screen: 'Creative Studio', tenant: brand?.name || '' },
      });
      if (error) throw error;
      const reply = typeof data?.reply === 'string' ? data.reply : '';
      const match = reply.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('AI chưa trả về nội dung đúng định dạng. Hãy thử mô tả ngắn hơn.');
      const result = JSON.parse(match[0]) as Record<string, unknown>;
      const clean = (key: string, fallback: string, max: number) =>
        (typeof result[key] === 'string' ? result[key] as string : fallback).trim().slice(0, max);
      const title = clean('title', 'VỮNG TAY LÁI', 100);
      const slogan = clean('slogan', 'Trọn vẹn mọi hành trình', 140);
      const support = clean('support', '', 160);
      const cta = clean('cta', 'LIÊN HỆ NHÀ XE', 60);
      setLayers((current) => {
        const keep = current.filter((x) => !['title', 'slogan', 'ai-support', 'ai-cta'].includes(x.id));
        return [
          ...keep,
          { id: 'title', text: title, x: 72, y: 245, width: 590, fontSize: 62, color: paletteColors.ink, weight: 800, align: 'left', visible: true },
          { id: 'slogan', text: slogan, x: 76, y: 350, width: 590, fontSize: 32, color: paletteColors.accent, weight: 600, align: 'left', visible: true },
          ...(support ? [{ id: 'ai-support', text: support, x: 78, y: 435, width: 560, fontSize: 24, color: paletteColors.ink, weight: 500, align: 'left' as CanvasTextAlign, visible: true }] : []),
          { id: 'ai-cta', text: cta, x: 78, y: 535, width: 360, fontSize: 25, color: paletteColors.ink, weight: 700, align: 'left', visible: true, background: paletteColors.accent },
        ];
      });
      setSelectedId('title');
      setMessage('AI đã tạo nội dung và đưa trực tiếp vào Canvas. Anh xem lại thông tin thực tế trước khi lưu.');
    } catch (error) {
      setMessage('Không tạo được ý tưởng AI: ' + errMsg(error));
    } finally {
      setAiBusy(false);
    }
  }

  async function generateAiBackground() {
    if (aiBusy || !aiPrompt.trim()) return;
    setAiBusy(true);
    setMessage('AI đang tạo phông nền quảng cáo…');
    try {
      const { data, error } = await supabase.functions.invoke('creative-image', {
        body: { prompt: aiPrompt.trim() },
      });
      if (error) throw error;
      if (typeof data?.image !== 'string' || !data.image) throw new Error(data?.error || 'Nhà cung cấp chưa trả ảnh.');
      const img = await loadImage('data:image/png;base64,' + data.image);
      setAiBackground(img);
      setAiBackgroundBlob(await (await fetch('data:image/png;base64,' + data.image)).blob());
      setMessage('Đã tạo nền AI. Ảnh xe thật vẫn là lớp riêng không chỉnh sửa; kiểm tra bố cục rồi mới lưu.');
    } catch (error) {
      setMessage('Không tạo được nền AI: ' + errMsg(error));
    } finally {
      setAiBusy(false);
    }
  }

  async function chooseVehiclePhoto(file?: File): Promise<boolean> {
    if (!file) return false;
    const check = validatePhotoFile(file);
    if (!check.ok) {
      setMessage(check.message);
      return false;
    }
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      URL.revokeObjectURL(url);
      setVehiclePhoto(img);
      setVehiclePhotoBlob(file);
      setMessage('Đã đưa ảnh xe gốc vào Canvas. Ảnh không bị AI chỉnh sửa; nhận diện xe được giữ nguyên bằng cách dùng nguyên bản.');
      return true;
    } catch {
      setMessage('Không đọc được ảnh xe. Hãy chọn tệp ảnh khác.');
      return false;
    }
  }

  async function openPhotoLibrary() {
    setPhotoLibraryOpen(true);
    setPhotoLibraryAssets([]);
    setPhotoLibraryLoading(true);
    setMessage('Đang tải ảnh từ thư viện nhà xe…');
    try {
      const { data, error } = await supabase.from('company_photo_assets')
        .select('id,tenant_id,category,original_path,original_mime,original_size,original_name')
        .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(PHOTO_LIBRARY_LIMIT);
      if (error) throw error;
      const rows = (data ?? []) as LibraryAsset[];
      if (!rows.length) {
        setPhotoLibraryAssets([]);
        setMessage(LIBRARY_TEXT.empty);
        return;
      }
      const signed = await supabase.storage.from(PHOTO_LIBRARY_BUCKET)
        .createSignedUrls(rows.map((x) => x.original_path), PHOTO_LIBRARY_URL_TTL_SECONDS);
      if (signed.error || !signed.data) throw signed.error ?? new Error(LIBRARY_TEXT.signedUrlFailed);
      // Chỉ giữ ảnh thuộc đúng nhà xe đang đăng nhập (RLS đã lọc; đây là lớp phòng thủ thứ hai).
      const { photos, missing } = joinSignedUrls(rows, signed.data, tenantId);
      setPhotoLibraryAssets(photos);
      setMessage(libraryStatus(rows.length, missing));
    } catch (error) {
      setMessage('Không tải được thư viện ảnh: ' + errMsg(error));
    } finally {
      setPhotoLibraryLoading(false);
    }
  }

  async function choosePhotoFromLibrary(item: LibraryPhoto) {
    if (photoSelectingId) return;
    setPhotoSelectingId(item.id);
    // Chặn treo khi mạng chậm: luôn kết thúc sau PHOTO_FETCH_TIMEOUT_MS.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PHOTO_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(item.url, { signal: controller.signal });
      if (!response.ok) throw new Error(selectErrorMessage(response.status));
      const blob = await response.blob();
      // Chỉ tin MIME thực tế của response/Blob; original_mime trong metadata không dùng để xác thực.
      const declaredMime = resolveDownloadedPhotoMime(response.headers.get('content-type'), blob.type);
      if (!declaredMime) throw new Error(LIBRARY_TEXT.tooBigOrEmpty);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const actualMime = sniffPhotoMime(bytes);
      if (!actualMime || actualMime !== declaredMime) throw new Error(LIBRARY_TEXT.tooBigOrEmpty);
      const check = validatePhotoFile({ type: actualMime, size: blob.size });
      if (!check.ok) throw new Error(LIBRARY_TEXT.tooBigOrEmpty);
      const file = new File([blob], item.original_name, { type: actualMime });
      const selected = await chooseVehiclePhoto(file);
      if (selected) setPhotoLibraryOpen(false);
    } catch (error) {
      const timedOut = controller.signal.aborted;
      setMessage('Không dùng được ảnh trong thư viện: ' + (timedOut ? LIBRARY_TEXT.timeout : errMsg(error)));
    } finally {
      clearTimeout(timer);
      setPhotoSelectingId(null);
    }
  }

  function addText() {
    const id = 'text-' + crypto.randomUUID();
    setLayers((items) => [...items, { id, text: 'Nội dung mới', x: 90, y: 500, width: 700, fontSize: 32, color: paletteColors.ink, weight: 600, align: 'left', visible: true }]);
    setSelectedId(id);
  }

  function addInfoCard() {
    const id = 'card-' + crypto.randomUUID();
    setLayers((items) => [...items, {
      id, text: 'TUYẾN ĐƯỜNG\nKhởi hành mỗi ngày\nHotline: 1900 xxxx',
      x: 820, y: 430, width: 300, fontSize: 26, color: '#102a43', weight: 600,
      align: 'left', visible: true, background: '#ffffff',
    }]);
    setSelectedId(id);
  }

  async function download() {
    const png = await snapshot();
    if (!png) { setMessage('Không tạo được ảnh PNG.'); return; }
    const url = URL.createObjectURL(png);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'banner-canvas.png'; anchor.click();
    URL.revokeObjectURL(url);
  }

  return <section className="bc-studio" aria-label="Canvas Creative Studio" data-mobile-panel={mobilePanel}>
    <div className="bc-head">
      <div><h3>Creative Studio · Canvas</h3><p className="muted small">Chọn ý tưởng, kéo thả từng lớp nội dung và chỉnh sửa trực tiếp trên thiết kế.</p></div>
      <span className="bc-brand">{brand?.name || 'Thương hiệu nhà xe'}</span>
    </div>
    <nav className="bc-mobile-nav" aria-label="Công cụ Canvas trên điện thoại">
      <button type="button" className={mobilePanel === 'layers' ? 'on' : ''} aria-pressed={mobilePanel === 'layers'} onClick={() => setMobilePanel('layers')}>Lớp & chỉnh sửa</button>
      <button type="button" className={mobilePanel === 'design' ? 'on' : ''} aria-pressed={mobilePanel === 'design'} onClick={() => setMobilePanel('design')}>Màu & mẫu</button>
      <button type="button" className={mobilePanel === 'ai' ? 'on' : ''} aria-pressed={mobilePanel === 'ai'} onClick={() => setMobilePanel('ai')}>Trợ lý AI</button>
    </nav>
    <div className="bc-concepts" aria-label="Chọn concept">
      {CONCEPTS.map((item) => <button key={item.id} type="button" className={conceptId === item.id ? 'on' : ''} onClick={() => {
        setConceptId(item.id);
        setPaletteColors(paletteFor(item));
        setLayers((current) => current.map((layer) => ({ ...layer, color: layer.id === 'slogan' ? item.accent : item.ink })));
      }}>{item.name}</button>)}
    </div>
    <div className="bc-palette" aria-label="Tùy chỉnh bảng màu">
      <strong>Màu nhận diện của nhà xe</strong>
      <label>Nền thiết kế <input type="color" value={paletteColors.background} onChange={(e) => setPaletteColors((p) => ({ ...p, background: e.target.value }))} /></label>
      <label>Màu nhấn <input type="color" value={paletteColors.accent} onChange={(e) => setPaletteColors((p) => ({ ...p, accent: e.target.value }))} /></label>
      <label>Màu chữ chính <input type="color" value={paletteColors.ink} onChange={(e) => {
        const ink = e.target.value;
        setPaletteColors((p) => ({ ...p, ink }));
        setLayers((current) => current.map((layer) => ['title', 'brand'].includes(layer.id) ? { ...layer, color: ink } : layer));
      }} /></label>
      <button type="button" className="btn small" onClick={() => {
        setPaletteColors(paletteFor(concept));
        setLayers((current) => current.map((layer) => ({ ...layer, color: layer.id === 'slogan' ? concept.accent : concept.ink })));
      }}>Đặt lại màu mẫu</button>
      <button type="button" className="btn small primary" disabled={paletteBusy} onClick={() => void saveTenantPalette()}>
        {paletteBusy ? 'Đang lưu…' : 'Lưu màu mặc định nhà xe'}
      </button>
      <p className="muted small">Bảng màu được lưu cùng thiết kế của từng nhà xe; không thay đổi màu sơn, logo hay tem trên ảnh xe thật.</p>
    </div>
    <div className="bc-ai-panel" style={{display:'grid',gap:8,padding:12,border:'1px solid var(--line)',borderRadius:12,background:'var(--surface)'}}>
      <strong>AI Creative Assistant · giao việc, AI tự viết nội dung</strong>
      <textarea rows={2} value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="Mô tả banner anh muốn…" />
      <div className="actions" style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" className="btn primary" disabled={aiBusy || !aiPrompt.trim()} onClick={() => void createAiConcept()}>{aiBusy ? 'AI đang sáng tạo…' : 'AI lên ý tưởng và đưa vào Canvas'}</button>
        <button type="button" className="btn" onClick={() => photoPicker.current?.click()}>Thêm ảnh xe thật</button>
        <button type="button" className="btn" disabled={photoLibraryLoading} onClick={() => void openPhotoLibrary()}>{photoLibraryLoading ? 'Đang tải thư viện…' : 'Chọn ảnh từ thư viện nhà xe'}</button>
        <button type="button" className="btn" disabled={aiBusy || !aiPrompt.trim()} onClick={() => void generateAiBackground()}>{aiBusy ? 'Đang tạo…' : 'AI tạo phông nền'}</button>
        <input ref={photoPicker} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { void chooseVehiclePhoto(e.target.files?.[0]); e.currentTarget.value = ''; }} />
      </div>
      <p className="muted small">AI dùng Gemini đã cấu hình để viết ý tưởng/nội dung. Ảnh xe được đặt nguyên bản, không thay đổi logo, màu sơn, biển số hay tem.</p>
      <p className="muted small">AI tạo phông nền dùng FLUX.2 Klein 4B trên Cloudflare Workers AI. Hạn mức miễn phí 10.000 Neurons/ngày; phải cấu hình tài khoản Cloudflare Workers Free. Trên gói Paid, vượt quota có thể bị tính phí. Khi hết quota trên gói Free, yêu cầu sẽ dừng. AI chỉ tạo nền, không chỉnh sửa ảnh xe thật.</p>
    </div>
    <div className="bc-layout">
      <aside className="bc-tools">
        <div className="bc-tool-title">Các lớp thiết kế</div>
        {layers.map((layer) => <button key={layer.id} type="button" className={'bc-layer' + (selectedId === layer.id ? ' on' : '')} onClick={() => setSelectedId(layer.id)}>
          <span>{layer.text || 'Lớp trống'}</span><small>{layer.visible ? 'Hiện' : 'Ẩn'}</small>
        </button>)}
        <button type="button" className="btn small" onClick={addText}>＋ Thêm chữ</button>
        <button type="button" className="btn small" onClick={addInfoCard}>＋ Thêm thẻ thông tin</button>
        {selected ? <div className="bc-properties">
          <b>Chỉnh lớp đang chọn</b>
          <label>Nội dung<textarea rows={3} maxLength={180} value={selected.text} onChange={(e) => setLayers((items) => items.map((x) => x.id === selected.id ? { ...x, text: e.target.value } : x))} /></label>
          <label>Cỡ chữ <input type="range" min="18" max="120" value={selected.fontSize} onChange={(e) => setLayers((items) => items.map((x) => x.id === selected.id ? { ...x, fontSize: Number(e.target.value) } : x))} /></label>
          <label>Màu chữ <input type="color" value={selected.color} onChange={(e) => setLayers((items) => items.map((x) => x.id === selected.id ? { ...x, color: e.target.value } : x))} /></label>
          {selected.background ? <label>Màu nền thẻ <input type="color" value={selected.background} onChange={(e) => setLayers((items) => items.map((x) => x.id === selected.id ? { ...x, background: e.target.value } : x))} /></label> : null}
          <label>Độ rộng <input type="range" min="180" max="1100" step="10" value={selected.width} onChange={(e) => setLayers((items) => items.map((x) => x.id === selected.id ? { ...x, width: Number(e.target.value) } : x))} /></label>
          <div className="actions">
            <button type="button" className="btn small" onClick={() => setLayers((items) => items.map((x) => x.id === selected.id ? { ...x, visible: !x.visible } : x))}>{selected.visible ? 'Ẩn lớp' : 'Hiện lớp'}</button>
            {!['title', 'slogan', 'brand'].includes(selected.id) ? <button type="button" className="btn small danger" onClick={() => { setLayers((items) => items.filter((x) => x.id !== selected.id)); setSelectedId('title'); }}>Xóa lớp</button> : null}
          </div>
        </div> : <p className="muted small">Chọn một lớp trên ảnh hoặc trong danh sách để chỉnh sửa.</p>}
        {message ? <p className="muted small" role="status">{message}</p> : null}
        <div className="actions"><button type="button" className="btn primary" onClick={() => void download()}>Xuất PNG</button></div>
      </aside>
      <div className="bc-workspace">
        <canvas ref={canvasRef} className="bc-canvas" aria-label="Bảng thiết kế có thể kéo thả"
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)} />
        <p className="muted small">Mẹo: kéo chữ để đổi vị trí; kéo nút ở góc khung chọn để điều chỉnh kích thước.</p>
        <BannerDesignLibrary tenantId={tenantId} getSnapshot={getSnapshot} onLoad={loadSaved} />
      </div>
    </div>
    {photoLibraryOpen ? <div className="bc-photo-picker-backdrop">
      <section className="bc-photo-picker" role="dialog" aria-modal="true" aria-labelledby="bc-photo-picker-title">
        <div className="bc-photo-picker-head">
          <div><h4 id="bc-photo-picker-title">Chọn ảnh từ thư viện nhà xe</h4><p className="muted small">Chỉ lấy ảnh gốc của đúng nhà xe đang đăng nhập; không chỉnh sửa ảnh trong bước chọn.</p></div>
          <button type="button" className="btn small" onClick={() => setPhotoLibraryOpen(false)}>Đóng</button>
        </div>
        {photoLibraryLoading ? <p className="muted small">Đang tải ảnh…</p>
          : photoLibraryAssets.length ? <div className="bc-photo-picker-grid">
            {photoLibraryAssets.map((item) => <article className="bc-photo-picker-card" key={item.id}>
              <img src={item.url} alt={item.original_name} loading="lazy" />
              <b title={item.original_name}>{item.original_name}</b>
              <span className="muted small">{item.category} · {(item.original_size / 1024 / 1024).toFixed(1)} MB</span>
              <button type="button" className="btn small primary" disabled={!!photoSelectingId} onClick={() => void choosePhotoFromLibrary(item)}>{photoSelectingId === item.id ? 'Đang nạp ảnh…' : 'Dùng ảnh này'}</button>
            </article>)}
          </div> : <p className="muted small">{LIBRARY_TEXT.emptyPicker}</p>}
        <p className="muted small" role="status">{photoLibraryLoading ? '' : message}</p>
      </section>
    </div> : null}
  </section>;
}
