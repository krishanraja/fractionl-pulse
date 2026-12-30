// In-process PostgreSQL. There is no DSN and no external HTTP transport.
// Only the table definitions, constraints, triggers and RPCs the handlers
// use are installed. This does not simulate Supabase auth, pg_cron or email.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

export function migration(prefix, dir = 'migrations') {
  const folder = new URL(`../../supabase/${dir}/`, import.meta.url);
  const files = readdirSync(folder).filter(name => name.startsWith(prefix + '_'));
  if (files.length !== 1) throw new Error(`Expected exactly one migration for ${prefix}`);
  return readFileSync(new URL(files[0], folder), 'utf8');
}

export async function postgres() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(migration('001').split('-- API keys table')[0]);
  await db.exec(migration('003').split('-- Add initial')[0]);
  await db.exec(migration('017'));
  await db.exec(migration('022').split('select cron.schedule')[0]);
  await db.exec(migration('024'));
  await db.exec(migration('026'));
  await db.exec(migration('20260811162916').split('update public.data_source_health')[0]);
  await db.exec(migration('029'));
  await db.exec(migration('031'));
  await db.exec(migration('032'));
  await db.exec(migration('033'));
  await db.exec(migration('034'));
  return db;
}

function col(name) {
  if (!/^[a-z_][a-z_0-9]*$/.test(name)) throw new Error('Unexpected identifier');
  return '"' + name + '"';
}

// Only the query operations exercised by the Edge handlers are supported.
// Parameters are bound. JSON conversion reflects PostgREST date/number types.
export function queryDatabase(db) {
  return async ({ table, op, data, filters, options }) => {
    try {
      if (op === 'rpc') {
        if (table === 'ack_export') {
          const args = [data.p_consumer, data.p_from, data.p_through, data.p_received, data.p_inserted, data.p_duplicate,
            data.p_refused, data.p_refused_sources, JSON.stringify(data.p_refusals)];
          const r = await db.query('select public.ack_export($1,$2,$3,$4,$5,$6,$7,$8,$9) as receipt', args);
          return { data: r.rows[0].receipt };
        }
        if (table === 'export_delivery_evidence') {
          const r = await db.query('select public.export_delivery_evidence($1,$2,$3,$4) as result',
            [data.p_consumer,data.p_sources,data.p_since,data.p_until]);
          return { data:r.rows[0].result };
        }
        if (table !== 'publish_fwi_v2') throw new Error('Unexpected procedure');
        const result = await db.query('select public.publish_fwi_v2($1,$2,$3) as receipt',
          [JSON.stringify(data.p_score), JSON.stringify(data.p_movers), data.p_force]);
        return { data: result.rows[0].receipt };
      }
      const args = [];
      const bind = value => '$' + args.push(value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
      let sql, limit, offset, unique = false, selected = false;
      const order = [], where = [];
      if (op === 'read') sql = 'select * from ' + col(table);
      else if (op === 'insert' || op === 'upsert') {
        const rows = Array.isArray(data) ? data : [data];
        if (!rows.length) return { data: [] };
        const keys = Object.keys(rows[0]);
        sql = `insert into ${col(table)} (${keys.map(col)}) values ` +
          rows.map(r => '(' + keys.map(k => bind(r[k])).join(',') + ')').join(',');
        if (op === 'upsert') {
          const conflict = options.onConflict.split(',');
          sql += ` on conflict (${conflict.map(col)}) `;
          sql += options.ignoreDuplicates ? 'do nothing' : 'do update set ' +
            keys.filter(k => !conflict.includes(k)).map(k => `${col(k)}=excluded.${col(k)}`).join(',');
        }
      } else if (op === 'update') {
        sql = `update ${col(table)} set ` + Object.entries(data).map(([k, v]) => col(k) + '=' + bind(v)).join(',');
      } else if (op === 'delete') sql = 'delete from ' + col(table);
      else throw new Error('Unexpected operation ' + op);
      for (const [kind, k, value] of filters) {
        const cmp = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=', contains: '@>' }[kind];
        if (cmp) where.push(col(k) + cmp + bind(value));
        else if (kind === 'is' && value === null) where.push(`${col(k)} is null`);
        else if (kind === 'in') where.push(`${col(k)} in (${value.map(bind)})`);
        else if (kind === 'select') selected = true;
        else if (kind === 'limit') limit = k;
        else if (kind === 'range') { offset = k; limit = value - k + 1; }
        else if (kind === 'order') order.push(col(k) + (value?.ascending === false ? ' desc' : ' asc'));
        else if (kind === 'single' || kind === 'maybeSingle') unique = kind;
        else throw new Error('Unsupported test filter ' + kind);
      }
      if (where.length) sql += ' where ' + where.join(' and ');
      const counted = op === 'read' && filters.some(([kind,, arg]) => kind === 'select' && arg?.count === 'exact');
      const count = counted
        ? (await db.query(`select count(*)::int as n from (${sql}) as matches`, args)).rows[0].n
        : undefined;
      if (order.length) sql += ' order by ' + order.join(',');
      if (limit != null) sql += ' limit ' + bind(limit);
      if (offset) sql += ' offset ' + bind(offset);
      if (op !== 'read') sql += ' returning *';
      const result = await db.query(`with matched as (${sql}) select to_jsonb(matched) as item from matched`, args);
      const rows = result.rows.map(r => r.item);
      if (unique && (rows.length > 1 || (!rows.length && unique === 'single'))) throw new Error('Wrong result count');
      return { count, data: unique ? rows[0] ?? null : op === 'read' || selected ? rows : null };
    } catch (error) {
      if (!error.code) throw error;
      return { error: { code: error.code, message: error.message }, data: null };
    }
  };
}
