// The partner sandbox uses separate account/session tables. No operation in
// this adapter can read or modify a customer account or the public catalog.
export function postgresPartners(sql) {
  return {
    async create(partnerId,email,passwordHash,state,tokenHash,expiresAt) {
      await sql.begin(async tx=>{
        await tx`INSERT INTO twiggy_partner_accounts(id,email,password_hash,state)
          VALUES (${partnerId},${email},${passwordHash},${tx.json(state)})`;
        await tx`INSERT INTO twiggy_partner_sessions(token_hash,partner_id,expires_at)
          VALUES (${tokenHash},${partnerId},${expiresAt})`;
      });
    },
    async findEmail(email) {
      return (await sql`SELECT id,password_hash,state->'partner' AS partner
        FROM twiggy_partner_accounts WHERE email=${email}`)[0];
    },
    async addSession(partnerId,tokenHash,expiresAt) {
      await sql`INSERT INTO twiggy_partner_sessions(token_hash,partner_id,expires_at)
        VALUES (${tokenHash},${partnerId},${expiresAt})`;
    },
    async lookup(tokenHash,now) {
      return (await sql`SELECT p.state->'partner' AS partner
        FROM twiggy_partner_sessions s JOIN twiggy_partner_accounts p ON p.id=s.partner_id
        WHERE s.token_hash=${tokenHash} AND s.expires_at>${now}`)[0]?.partner;
    },
    async revoke(tokenHash) {
      await sql`DELETE FROM twiggy_partner_sessions WHERE token_hash=${tokenHash}`;
    },
    async read(partnerId) {
      return (await sql`SELECT state FROM twiggy_partner_accounts WHERE id=${partnerId}`)[0]?.state;
    },
    async transact(partnerId,fn) {
      return await sql.begin(async tx=>{
        const [row]=await tx`SELECT state FROM twiggy_partner_accounts WHERE id=${partnerId} FOR NO KEY UPDATE`;
        if(!row)return undefined;
        const before=JSON.stringify(row.state);
        const result=await fn(row.state);
        if(before!==JSON.stringify(row.state))await tx`UPDATE twiggy_partner_accounts
          SET state=${tx.json(row.state)} WHERE id=${partnerId}`;
        return result;
      });
    },
  };
}

export function sqlitePartners({get,run,serialized,transaction}) {
  return {
    create(partnerId,email,passwordHash,state,tokenHash,expiresAt) {
      return serialized(()=>transaction(()=>{
        run('INSERT INTO twiggy_partner_accounts(id,email,password_hash,state) VALUES (?,?,?,?)',
          partnerId,email,passwordHash,JSON.stringify(state));
        run('INSERT INTO twiggy_partner_sessions(token_hash,partner_id,expires_at) VALUES (?,?,?)',
          tokenHash,partnerId,expiresAt);
      }));
    },
    findEmail(email) {
      return serialized(()=>{
        const row=get("SELECT id,password_hash,json_extract(state,'$.partner') AS partner FROM twiggy_partner_accounts WHERE email=?",email);
        return row?{...row,partner:JSON.parse(row.partner)}:undefined;
      });
    },
    addSession(partnerId,tokenHash,expiresAt) {
      return serialized(()=>run('INSERT INTO twiggy_partner_sessions(token_hash,partner_id,expires_at) VALUES (?,?,?)',
        tokenHash,partnerId,expiresAt));
    },
    lookup(tokenHash,now) {
      return serialized(()=>{
        const row=get(`SELECT json_extract(p.state,'$.partner') AS partner
          FROM twiggy_partner_sessions s JOIN twiggy_partner_accounts p ON p.id=s.partner_id
          WHERE s.token_hash=? AND s.expires_at>?`,tokenHash,now);
        return row?JSON.parse(row.partner):undefined;
      });
    },
    revoke(tokenHash) {
      return serialized(()=>run('DELETE FROM twiggy_partner_sessions WHERE token_hash=?',tokenHash));
    },
    read(partnerId) {
      return serialized(()=>{
        const row=get('SELECT state FROM twiggy_partner_accounts WHERE id=?',partnerId);
        return row?JSON.parse(row.state):undefined;
      });
    },
    transact(partnerId,fn) {
      return serialized(()=>transaction(async()=>{
        const row=get('SELECT state FROM twiggy_partner_accounts WHERE id=?',partnerId);
        if(!row)return undefined;
        const state=JSON.parse(row.state);
        const result=await fn(state);
        const updated=JSON.stringify(state);
        if(updated!==row.state)run('UPDATE twiggy_partner_accounts SET state=? WHERE id=?',updated,partnerId);
        return result;
      }));
    },
  };
}
