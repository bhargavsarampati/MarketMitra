import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, Percent } from 'lucide-react'
import { drawCard, formats, themes } from './card-art'
import { greeting } from './campaign'
import type { Product } from './model'
import { amount, offer } from './offer'

export function Promo({ product }: { product: Product }) {
  const [format, setFormat] = useState<keyof typeof formats>('Square')
  const [theme, setTheme] = useState<keyof typeof themes>('Citrus')
  const [title, setTitle] = useState(product.product)
  const [brand, setBrand] = useState(product.name)
  const [line, setLine] = useState(greeting(product))
  const off = { English: 'OFF', Hindi: 'छूट', Telugu: 'తగ్గింపు' }[product.language]
  const was = { English: 'Was', Hindi: 'मूल कीमत', Telugu: 'అసలు ధర' }[product.language]
  const [cta, setCta] = useState(
    product.cta ||
      { English: 'Message to order', Hindi: 'ऑर्डर के लिए मैसेज करें', Telugu: 'ఆర్డర్ కోసం మెసేజ్ చేయండి' }[
        product.language
      ],
  )
  const [price, setPrice] = useState(product.price)
  const [discount, setDiscount] = useState('')
  const [fit, setFit] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [problem, setProblem] = useState('')
  const [ready, setReady] = useState(false)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [photoError, setPhotoError] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  let deal: ReturnType<typeof offer> = null
  let error = ''
  try {
    deal = offer(price, discount)
  } catch (e) {
    error = (e as Error).message
  }
  useEffect(() => {
    if (!product.photo) return
    const source = new Image()
    source.onload = () => setImage(source)
    source.onerror = () => setPhotoError(true)
    source.src = product.photo
    return () => {
      source.onload = source.onerror = null
    }
  }, [product.photo])
  useEffect(() => {
    setReady(false)
    setFeedback('')
    setProblem('')
    if (error || (product.photo && !image && !photoError)) return
    let cancelled = false
    async function paint() {
      try {
        await Promise.all([
          document.fonts.load('400 90px "Instrument Serif"'),
          document.fonts.load('600 35px "Inter Variable"'),
        ])
        if (cancelled || !canvas.current) return
        drawCard(canvas.current, {
          title: title.trim() || 'Product name',
          brand,
          line,
          cta,
          off,
          deal: offer(price, discount),
          image,
          fit,
          theme,
          format,
        })
        setReady(true)
      } catch (e) {
        if (!cancelled) setProblem((e as Error).message)
      }
    }
    void paint()
    return () => {
      cancelled = true
    }
  }, [
    title,
    brand,
    line,
    cta,
    off,
    price,
    discount,
    image,
    fit,
    theme,
    format,
    error,
    product.photo,
    photoError,
  ])
  const valid = ready && !!title.trim() && !error && !problem
  async function copy() {
    const pricing = deal
      ? amount(deal.final) +
        (deal.percent
          ? ' · ' + deal.percent + '% ' + off.toLowerCase() + ' · ' + was + ' ' + amount(deal.original)
          : '')
      : ''
    try {
      await navigator.clipboard.writeText(
        [brand, line, title, pricing, cta]
          .map((s) => s.trim())
          .filter(Boolean)
          .join('\n'),
      )
      setFeedback('Offer copied')
    } catch {
      setFeedback('Allow clipboard access and try again.')
    }
  }
  function download() {
    const a = document.createElement('a')
    a.href = canvas.current!.toDataURL('image/png')
    a.download = 'MarketMitra-' + format + '.png'
    a.click()
  }
  return (
    <div className="promo">
      <div className="promo-view">
        <div className="promo-frame">
          <canvas
            aria-label="Promo card preview"
            ref={canvas}
            style={{ visibility: ready ? 'visible' : 'hidden' }}
          />
          {!ready && <span>{error || problem || 'Preparing preview…'}</span>}
        </div>
        <small>1080 × {formats[format]} px · PNG</small>
        {image && (
          <label className="promo-fit">
            <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} />
            Show full photo
          </label>
        )}
        {photoError && <small>Photo unavailable. Using the illustrated design.</small>}
      </div>
      <div className="promo-settings">
        <div className="promo-formats" role="group" aria-label="Card format">
          {(Object.keys(formats) as (keyof typeof formats)[]).map((f) => (
            <button key={f} aria-pressed={format === f} onClick={() => setFormat(f)}>
              <i style={{ height: 16, width: Math.round((16 * 1080) / formats[f]) }} />
              {f}
            </button>
          ))}
        </div>
        <div className="promo-themes">
          <strong>Palette</strong>
          {(Object.keys(themes) as (keyof typeof themes)[]).map((t) => (
            <button
              key={t}
              title={t}
              aria-label={t + ' palette'}
              aria-pressed={t === theme}
              onClick={() => setTheme(t)}
              style={{
                background: 'linear-gradient(135deg,' + themes[t][0] + ' 50%,' + themes[t][2] + ' 50%)',
              }}
            />
          ))}
          <small>{theme}</small>
        </div>
        <label>
          Headline
          <input
            placeholder="Product name"
            value={title}
            maxLength={100}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="pair">
          <label>
            Brand
            <input
              value={brand}
              placeholder="Shop name"
              maxLength={70}
              onChange={(e) => setBrand(e.target.value)}
            />
          </label>
          <label>
            Call to action
            <input value={cta} maxLength={100} onChange={(e) => setCta(e.target.value)} />
          </label>
        </div>
        <label>
          Tagline
          <input
            placeholder="Optional occasion or benefit"
            value={line}
            maxLength={90}
            onChange={(e) => setLine(e.target.value)}
          />
        </label>
        <div className="promo-deal">
          <strong>
            <Percent />
            Discount calculator
          </strong>
          <div className="pair">
            <label>
              Original price (₹)
              <input
                inputMode="decimal"
                value={price}
                maxLength={12}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Optional"
              />
            </label>
            <label>
              Discount (%)
              <input
                inputMode="decimal"
                value={discount}
                maxLength={6}
                onChange={(e) => setDiscount(e.target.value)}
                placeholder="0"
              />
            </label>
          </div>
          {deal && (
            <div className="promo-total">
              <span>
                Sale price <b>{amount(deal.final)}</b>
              </span>
              {deal.savings > 0 && <span>Save {amount(deal.savings)}</span>}
            </div>
          )}
        </div>
        <small role="status">
          {feedback ||
            error ||
            problem ||
            (!title.trim()
              ? 'Enter a headline to export.'
              : 'Card edits leave your product and saved drafts unchanged.')}
        </small>
        <div className="promo-export">
          <button className="outline" onClick={copy} disabled={!valid}>
            {feedback === 'Offer copied' ? <Check /> : <Copy />}Copy offer
          </button>
          <button className="primary" onClick={download} disabled={!valid}>
            <Download />
            Download PNG
          </button>
        </div>
      </div>
    </div>
  )
}
