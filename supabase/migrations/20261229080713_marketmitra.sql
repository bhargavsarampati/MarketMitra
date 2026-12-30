-- Only the Python API connects to this schema. Do not expose it via PostgREST.
create schema marketmitra;
revoke all on schema marketmitra from public;

create table marketmitra.users (
    id text primary key,
    email text unique,
    password bytea,
    brand text not null,
    check ((email is null) = (password is null))
);

create table marketmitra.sessions (
    token text primary key,
    userid text not null references marketmitra.users(id) on delete cascade,
    expires bigint not null
);
create index session_owner on marketmitra.sessions(userid);

create table marketmitra.entries (
    id text primary key,
    userid text not null references marketmitra.users(id) on delete cascade,
    created bigint not null,
    product text not null,
    content text not null,
    mode text not null,
    favorite boolean not null default false,
    studio text,
    revision integer not null default 0
);
create index recent on marketmitra.entries(userid, created desc);

-- The one-time import enables login with a generated password after verification.
create role marketmitra_app nologin;
grant usage on schema marketmitra to marketmitra_app;
grant select, insert, update, delete on all tables in schema marketmitra to marketmitra_app;
