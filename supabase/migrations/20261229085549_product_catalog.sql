-- Catalog records are reusable inputs. Removing one never deletes a campaign.
create table marketmitra.products (
    id text primary key,
    userid text not null references marketmitra.users(id) on delete cascade,
    details text not null,
    photo text not null,
    updated bigint not null,
    revision integer not null default 0
);
create index product_owner on marketmitra.products(userid, updated desc);
revoke all on marketmitra.products from public, anon, authenticated;
grant select, insert, update, delete on marketmitra.products to marketmitra_app;
