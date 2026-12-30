import { useEffect, useState } from 'react'
import { BookOpen, Check, Package, Search, Trash2 } from 'lucide-react'
import { api } from './ui'
import type { Product } from './model'
import { amount } from './offer'

export type ProductRef = { id: string; revision: number }
type Row = ProductRef & { title: string; price: string; updated: number; brand: string }

export function Catalog({
  current,
  linked,
  link,
  open,
  busy,
  task,
  signedIn,
  login,
}: {
  current: Product
  linked: ProductRef | null
  link: (ref: ProductRef | null) => void
  open: (product: Product, ref: ProductRef) => void
  busy: boolean
  task: (label: string, fn: () => Promise<void>) => void
  signedIn: boolean
  login: () => void
}) {
  const [items, setItems] = useState<Row[]>([])
  const [query, setQuery] = useState('')
  const [feedback, setFeedback] = useState('')
  const [confirm, setConfirm] = useState<{ id: string; action: 'open' | 'remove' }>()
  useEffect(() => {
    if (signedIn) task('Loading catalog', async () => setItems(await api<Row[]>('products')))
  }, [signedIn])
  if (!signedIn)
    return (
      <div className="catalog">
        <p>
          Sign in to save product photos, prices and writing preferences. Reuse them for your next
          campaign.
        </p>
        <button className="primary" onClick={login}>
          Sign in to save products
        </button>
      </div>
    )
  const save = (ref: ProductRef | null) =>
    task('Saving product', async () => {
      const saved = await api<ProductRef>('save-product', { ...ref, product: current })
      link(saved)
      setItems([
        {
          ...saved,
          title: current.product.trim(),
          price: current.price,
          brand: current.name,
          updated: Date.now(),
        },
        ...items.filter((r) => r.id !== saved.id),
      ])
      setQuery('')
      setFeedback(ref ? 'Product updated' : 'Saved to your catalog')
      setConfirm(undefined)
    })
  const choose = (row: Row) =>
    task('Opening product', async () => {
      const { id, revision, product } = await api<ProductRef & { product: Product }>(
        'products/' + row.id,
      )
      open(product, { id, revision })
    })
  const remove = (row: Row) =>
    task('Removing product', async () => {
      await api('remove-product', { id: row.id, revision: row.revision })
      if (linked?.id === row.id) link(null)
      setItems(items.filter((r) => r.id !== row.id))
      setConfirm(undefined)
      setFeedback('Product removed. Saved campaigns are unchanged.')
    })
  const visible = items.filter((r) =>
    (r.title + ' ' + r.brand).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const active = items.find((r) => r.id === linked?.id)
  return (
    <div className="catalog">
      <div className="catalog-current">
        {current.photo ? <img alt="" src={current.photo} /> : <Package />}
        <div>
          <small>{active ? 'Editing ' + active.title : 'In Studio'}</small>
          <strong>{current.product.trim() || 'Enter a product name in Studio'}</strong>
        </div>
        <div className="catalog-buttons">
          <button
            className="primary"
            disabled={busy || !current.product.trim()}
            onClick={() => save(linked)}
          >
            {linked ? 'Update product' : 'Save to catalog'}
          </button>
          {linked && (
            <button
              className="link"
              disabled={busy || !current.product.trim()}
              onClick={() => save(null)}
            >
              Save as new
            </button>
          )}
        </div>
      </div>
      {feedback && (
        <small className="catalog-saved" role="status">
          <Check />
          {feedback}
        </small>
      )}
      <div className="catalog-find">
        <Search />
        <input
          aria-label="Search catalog"
          placeholder="Search by product or brand"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setConfirm(undefined)
          }}
        />
      </div>
      <small>
        {items.length} saved {items.length === 1 ? 'product' : 'products'}
      </small>
      {!visible.length && !busy && (
        <p>
          {items.length
            ? 'No matching products.'
            : 'Save the current product to reuse its details and photo without generating any copy.'}
        </p>
      )}
      <div className="catalog-list">
        {visible.map((row) => (
          <div key={row.id}>
            <div className="catalog-item">
              <div>
                <strong>{row.title}</strong>
                <small>
                  {[
                    row.brand,
                    row.price && amount(Math.round(Number(row.price) * 100)),
                    new Date(row.updated).toLocaleDateString(),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <button
                className="link"
                disabled={busy}
                onClick={() => {
                  if (current.product || current.photo || current.features || current.price)
                    setConfirm({ id: row.id, action: 'open' })
                  else choose(row)
                }}
              >
                <BookOpen />
                Use product
              </button>
              <button
                className="icon"
                disabled={busy}
                aria-label={'Remove ' + row.title + ' from catalog'}
                onClick={() => setConfirm({ id: row.id, action: 'remove' })}
              >
                <Trash2 />
              </button>
            </div>
            {confirm?.id === row.id && (
              <div className="catalog-confirm">
                <small>
                  {confirm.action === 'remove'
                    ? 'Remove this product? Saved campaigns will stay in History.'
                    : 'Replace the current form? Unsaved changes will be lost.'}
                </small>
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => (confirm.action === 'remove' ? remove(row) : choose(row))}
                >
                  {confirm.action === 'remove' ? 'Remove product' : 'Replace form'}
                </button>
                <button disabled={busy} onClick={() => setConfirm(undefined)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
