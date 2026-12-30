import { amount, type offer } from './offer'

export const formats = { Square: 1080, Portrait: 1350, Story: 1920 }
export const themes = {
  Citrus: ['#fff3db', '#3f2012', '#c13b0a', '#ffb443'],
  Grove: ['#123e36', '#fff5d9', '#e8f5a5', '#65a991'],
  Berry: ['#fce5ec', '#530e30', '#981753', '#f49d9b'],
  Ink: ['#172344', '#f8f6ff', '#c4cbff', '#6a78b8'],
}
type Art = {
  format: keyof typeof formats
  theme: keyof typeof themes
  title: string
  brand: string
  line: string
  cta: string
  off: string
  deal: ReturnType<typeof offer>
  image: HTMLImageElement | null
  fit: boolean
}
export function drawCard(canvas: HTMLCanvasElement, art: Art) {
  const w = (canvas.width = 1080)
  const h = (canvas.height = formats[art.format])
  const c = canvas.getContext('2d')!
  const [paper, ink, accent, tint] = themes[art.theme]
  const { image, deal } = art
  const serif = '"Instrument Serif", Georgia, serif'
  const sans = '"Inter Variable", system-ui, sans-serif'
  const story = art.format === 'Story'
  const safe = story ? 155 : 0
  const top = safe + (art.brand.trim() ? 132 : 56)
  const bottom = h - safe - (story ? 540 : 446)
  function fill(color: string) {
    c.fillStyle = color
  }
  function box(x: number, y: number, width: number, height: number, radius: number) {
    c.beginPath()
    c.roundRect(x, y, width, height, radius)
  }
  function label(
    text: string,
    x: number,
    y: number,
    width: number,
    size: number,
    color: string,
    weight = 600,
  ) {
    c.font = weight + ' ' + size + 'px ' + sans
    const ratio = Math.min(1, width / Math.max(c.measureText(text).width, 1))
    if (ratio * size < 21) throw Error('Shorten the brand, price or call to action to fit the card.')
    c.font = weight + ' ' + size * ratio + 'px ' + sans
    fill(color)
    c.fillText(text, x, y)
    return c.measureText(text).width
  }
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  fill(paper)
  c.fillRect(0, 0, w, h)
  if (art.brand.trim()) {
    c.letterSpacing = '5px'
    const span = label(art.brand.toLocaleUpperCase(), 540, safe + 72, 790, 35, ink)
    c.letterSpacing = '0px'
    fill(ink)
    c.fillRect(56, safe + 72, 447 - span / 2, 2)
    c.fillRect(577 + span / 2, safe + 72, 447 - span / 2, 2)
  }
  c.save()
  const frame = bottom - top
  box(54, top, 972, frame, 34)
  c.clip()
  fill(tint)
  c.fillRect(54, top, 972, frame)
  if (image) {
    const scale = (art.fit ? Math.min : Math.max)(972 / image.naturalWidth, frame / image.naturalHeight)
    const width = image.naturalWidth * scale,
      height = image.naturalHeight * scale
    c.imageSmoothingQuality = 'high'
    if (art.fit) {
      const cover = Math.max(1100 / image.naturalWidth, (frame + 128) / image.naturalHeight)
      const backdropW = image.naturalWidth * cover
      const backdropH = image.naturalHeight * cover
      c.save()
      c.filter = 'blur(36px)'
      c.globalAlpha = 0.7
      c.drawImage(image, 540 - backdropW / 2, top + (frame - backdropH) / 2, backdropW, backdropH)
      c.restore()
    }
    c.drawImage(image, 540 - width / 2, top + (frame - height) / 2, width, height)
  } else {
    // An abstract sun print for products without a photograph.
    c.translate(540, top + frame * 0.48)
    const radius = Math.min(170, frame * 0.28)
    for (let i = 0; i < 48; i++) {
      c.rotate(Math.PI / 24)
      fill(i % 2 ? paper : accent)
      c.beginPath()
      c.moveTo(-4, radius)
      c.lineTo(-42, 900)
      c.lineTo(42, 900)
      c.lineTo(4, radius)
      c.fill()
    }
    fill(paper)
    c.beginPath()
    c.arc(0, 0, radius + 9, 0, Math.PI * 2)
    c.fill()
    fill(accent)
    c.beginPath()
    c.arc(0, 0, radius - 8, 0, Math.PI * 2)
    c.fill()
  }
  c.restore()
  if (deal?.percent) {
    c.save()
    c.translate(892, top + 135)
    c.rotate(0.13)
    fill(accent)
    c.beginPath()
    for (let i = 0; i < 48; i++) {
      const r = i % 2 ? 104 : 114
      c.lineTo(r * Math.cos((i * Math.PI) / 24), r * Math.sin((i * Math.PI) / 24))
    }
    c.closePath()
    c.fill()
    label(deal.percent + '%', 0, -14, 172, 60, paper, 750)
    label(art.off, 0, 39, 138, 30, paper, 700)
    c.restore()
  }
  const priceY = h - safe - 102
  const line = art.line.trim()
  const titleTop = bottom + (line ? 103 : 30)
  if (line) label(line, 540, bottom + 66, 920, 36, ink, 500)
  const titleEnd = priceY - 98
  const words = art.title.trim().split(/\s+/)
  const maxHeight = titleEnd - titleTop
  for (let size = Math.min(story ? 142 : 118, maxHeight); size >= 32; size -= 2) {
    c.font = '400 ' + size + 'px ' + serif
    const lines = ['']
    for (const word of words) {
      const next = (lines.at(-1) + ' ' + word).trim()
      if (c.measureText(next).width > 952) lines.push(word)
      else lines[lines.length - 1] = next
    }
    if (lines.length * size * 1.12 > maxHeight || lines.some((l) => c.measureText(l).width > 952)) {
      if (size < 34) throw Error('Shorten the headline to fit the card.')
      continue
    }
    fill(ink)
    lines.forEach((l, i) =>
      c.fillText(l, 540, (titleTop + titleEnd) / 2 + (i - (lines.length - 1) / 2) * size * 1.12),
    )
    break
  }
  const cta = art.cta.trim()
  if (deal) {
    const cx = cta ? 287 : 540
    if (deal.percent) {
      const old = label(amount(deal.original), cx, priceY - 44, 435, 32, ink, 450)
      fill(ink)
      c.fillRect(cx - old / 2 - 4, priceY - 45, old + 8, 2.5)
    }
    label(amount(deal.final), cx, priceY + (deal.percent ? 16 : 0), 455, 64, ink, 700)
  }
  if (cta) {
    const cx = deal ? 779 : 540,
      width = deal ? 494 : 820
    fill(accent)
    box(cx - width / 2, priceY - 51, width, 102, 52)
    c.fill()
    label(cta, cx, priceY, width - 56, 37, paper, 650)
  }
}
