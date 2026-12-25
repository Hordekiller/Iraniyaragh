BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SELECT jsonb_build_object('kind','constraint','schema',n.nspname,'table',coalesce(rel.relname,dt.typname),'domain',dt.typname,'name',c.conname,'type',c.contype,
 'keys',c.conkey,'foreignKeys',c.confkey,'foreignSchema',fn.nspname,'foreignTable',fr.relname,'indexName',ix.relname,
 'validated',c.convalidated,'enforced',c.conenforced,'deferrable',c.condeferrable,'deferred',c.condeferred,
 'local',c.conislocal,'inheritedCount',c.coninhcount,'noInherit',c.connoinherit,'period',c.conperiod,'definition',pg_get_constraintdef(c.oid,false))::text
FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
LEFT JOIN pg_class rel ON rel.oid=c.conrelid LEFT JOIN pg_type dt ON dt.oid=c.contypid
LEFT JOIN pg_class fr ON fr.oid=c.confrelid LEFT JOIN pg_namespace fn ON fn.oid=fr.relnamespace
LEFT JOIN pg_class ix ON ix.oid=c.conindid
WHERE n.nspname='public'
ORDER BY n.nspname COLLATE "C",coalesce(rel.relname,dt.typname) COLLATE "C",c.conname COLLATE "C",c.contype;
SELECT jsonb_build_object('kind','index','schema',ns.nspname,'table',tbl.relname,'name',idx.relname,
 'unique',i.indisunique,'primary',i.indisprimary,'exclusion',i.indisexclusion,'immediate',i.indimmediate,
 'valid',i.indisvalid,'ready',i.indisready,'live',i.indislive,'nullsNotDistinct',i.indnullsnotdistinct,
 'keys',i.indkey::text,'options',i.indoption::text,'attributeCount',i.indnatts,'keyAttributeCount',i.indnkeyatts,
 'definition',pg_get_indexdef(idx.oid))::text
FROM pg_index i JOIN pg_class idx ON i.indexrelid=idx.oid JOIN pg_class tbl ON i.indrelid=tbl.oid
JOIN pg_namespace ns ON ns.oid=tbl.relnamespace
WHERE ns.nspname='public'
ORDER BY tbl.relname COLLATE "C",idx.relname COLLATE "C";
COMMIT;
