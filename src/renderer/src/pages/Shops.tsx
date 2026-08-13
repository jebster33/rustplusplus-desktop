import React, { useMemo, useState } from 'react'
import { api, useApp } from '../state'
import { Icon } from '../components/Icon'
import { Card, Empty } from '../components/ui'
import { gridFromCoords, itemName } from '@shared/catalog'
import itemsJson from '@shared/items.json'

const ITEMS = itemsJson as Record<string, string>
const ITEM_LIST = Object.entries(ITEMS).map(([id, name]) => ({
  id: Number(id),
  name
}))

export function Shops() {
  const { state } = useApp()
  const [query, setQuery] = useState('')
  const [watchQuery, setWatchQuery] = useState('')
  const mapSize = state.info?.mapSize ?? 0
  const watch = state.settings.shopWatchlist

  const shops = useMemo(
    () => state.markers.filter((m) => m.type === 'VendingMachine'),
    [state.markers]
  )

  const listings = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = shops.flatMap((shop) =>
      (shop.sellOrders ?? []).map((order) => ({ shop, order }))
    )
    if (!q) return rows.slice(0, 400)
    return rows
      .filter(
        ({ shop, order }) =>
          itemName(order.itemId).toLowerCase().includes(q) ||
          itemName(order.currencyId).toLowerCase().includes(q) ||
          (shop.name ?? '').toLowerCase().includes(q)
      )
      .slice(0, 400)
  }, [shops, query])

  const suggestions = useMemo(() => {
    const q = watchQuery.trim().toLowerCase()
    if (!q) return []
    return ITEM_LIST.filter(
      (i) => i.name.toLowerCase().includes(q) && !watch.includes(i.id)
    ).slice(0, 8)
  }, [watchQuery, watch])

  const toggleWatch = (id: number) => {
    const next = watch.includes(id)
      ? watch.filter((w) => w !== id)
      : [...watch, id]
    api.updateSettings({ shopWatchlist: next })
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Vending machines</h1>
          <p>
            Every shop the server reports, plus a watchlist that pings you when
            something you want comes in stock.
          </p>
        </div>
      </div>

      <Card title="Watchlist" icon="target" style={{ marginBottom: 16 }}>
        <p style={{ margin: '0 0 12px', color: 'var(--text-dim)', fontSize: 13 }}>
          Rust++ compares every vending machine poll against this list and fires
          the <strong>Watched item in stock</strong> notification on a new
          listing.
        </p>
        <div style={{ position: 'relative', maxWidth: 340, marginBottom: 12 }}>
          <input
            className="input"
            placeholder="Add an item to watch…"
            value={watchQuery}
            onChange={(e) => setWatchQuery(e.target.value)}
          />
          {suggestions.length > 0 && (
            <div
              className="card"
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 10,
                marginTop: 4
              }}
            >
              {suggestions.map((s) => (
                <button
                  key={s.id}
                  className="row"
                  style={{
                    width: '100%',
                    background: 'transparent',
                    border: 0,
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                  onClick={() => {
                    toggleWatch(s.id)
                    setWatchQuery('')
                  }}
                >
                  <span className="grow title">{s.name}</span>
                  <Icon name="plus" size={14} />
                </button>
              ))}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {watch.length === 0 && (
            <span style={{ color: 'var(--text-faint)', fontSize: 13 }}>
              Nothing watched yet.
            </span>
          )}
          {watch.map((id) => (
            <button
              key={id}
              className="chip active"
              onClick={() => toggleWatch(id)}
              title="Remove from watchlist"
            >
              {itemName(id)}
              <Icon name="x" size={12} />
            </button>
          ))}
        </div>
      </Card>

      <div
        style={{
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          marginBottom: 12
        }}
      >
        <span style={{ color: 'var(--text-dim)', fontSize: 13 }}>
          {shops.length} shops · {listings.length} listings
        </span>
        <div style={{ marginLeft: 'auto', position: 'relative', width: 260 }}>
          <Icon
            name="search"
            size={14}
            style={{
              position: 'absolute',
              left: 10,
              top: 10,
              color: 'var(--text-faint)'
            }}
          />
          <input
            className="input"
            style={{ paddingLeft: 32 }}
            placeholder="Search listings…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <Card bodyClass="">
        {listings.length === 0 ? (
          <Empty icon="shop" title="No listings">
            Vending machine contents come from the map-marker poll — give it a
            few seconds after connecting.
          </Empty>
        ) : (
          listings.map(({ shop, order }, i) => (
            <div className="row" key={`${shop.id}-${i}`}>
              <div
                className="icon-tile"
                style={{
                  background: 'rgba(108,191,106,0.12)',
                  color: 'var(--green)'
                }}
              >
                <Icon name="shop" size={16} />
              </div>
              <div className="grow">
                <div className="title">
                  {order.quantity}x {itemName(order.itemId)}
                  {order.itemIsBlueprint && ' (BP)'}
                </div>
                <div className="sub">
                  {shop.name || 'Shop'} ·{' '}
                  {gridFromCoords(shop.x, shop.y, mapSize) ?? 'Ocean'}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 13 }}>
                  {order.costPerItem}x {itemName(order.currencyId)}
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    color:
                      order.amountInStock > 0
                        ? 'var(--text-faint)'
                        : 'var(--red)'
                  }}
                >
                  {order.amountInStock > 0
                    ? `${order.amountInStock} in stock`
                    : 'out of stock'}
                </div>
              </div>
              <button
                className="btn ghost sm icon"
                title={
                  watch.includes(order.itemId)
                    ? 'Stop watching'
                    : 'Watch this item'
                }
                onClick={() => toggleWatch(order.itemId)}
                style={{
                  color: watch.includes(order.itemId)
                    ? 'var(--accent)'
                    : undefined
                }}
              >
                <Icon name="target" size={15} />
              </button>
            </div>
          ))
        )}
      </Card>
    </>
  )
}
