// طبقة البيانات: كل اتصال بـ Supabase يمر من هنا.
(() => {
  if (window.JADA_API) return;
  const cfg = window.JADA_CONFIG || {};
  const configured = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !String(cfg.SUPABASE_URL).startsWith('YOUR_') && window.supabase && window.supabase.createClient);
  if (!configured) { window.JADA_API = { configured: false }; return; }

  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const ok = ({ data, error }) => { if (error) throw error; return data; };

  window.JADA_API = {
    configured: true,

    // للجميع
    publicState: async (eventId) => ok(await sb.rpc('public_state', eventId ? { p_event_id: eventId } : {})),
    adminOverview: async () => ok(await sb.rpc('admin_overview')),
    eventResults: async (id) => ok(await sb.rpc('event_results', { p_event_id: id })),

    // للمحكّمين
    judgeSession: async (code) => ok(await sb.rpc('judge_session', { p_code: code })),
    submitScore: async (code, teamId, vals, worthy, note) =>
      ok(await sb.rpc('submit_score', { p_code: code, p_team_id: teamId, p_vals: vals, p_worthy: worthy, p_note: note || '' })),

    // للمنظّمين
    getUser: async () => { const { data } = await sb.auth.getSession(); return data.session ? data.session.user : null; },
    onAuth: (fn) => sb.auth.onAuthStateChange((event, session) => fn(session ? session.user : null, event)),
    resetPassword: async (email, redirectTo) => ok(await sb.auth.resetPasswordForEmail(email, { redirectTo })),
    updatePassword: async (password) => ok(await sb.auth.updateUser({ password })),
    signIn: async (email, password) => ok(await sb.auth.signInWithPassword({ email, password })),
    signOut: async () => { await sb.auth.signOut(); },
    isAdmin: async () => !!ok(await sb.rpc('is_admin')),
    myAccess: async () => ok(await sb.rpc('my_access')),
    // Invitation: the same sign-in link, sent to someone who was just given access (creates their account if needed)
    verifyCode: async (email, token) => ok(await sb.auth.verifyOtp({ email: String(email).trim().toLowerCase(), token: String(token).replace(/\s/g, ''), type: 'email' })),
    setStaffPassword: async (email, password) => ok(await sb.rpc('set_staff_password', { p_email: String(email).trim().toLowerCase(), p_password: password })),
    signInAnon: async () => ok(await sb.auth.signInAnonymously()),
    claimAccess: async (token) => ok(await sb.rpc('claim_access', { p_token: token })),
    accessLink: async (email, renew) => ok(await sb.rpc('access_link', { p_email: String(email).trim().toLowerCase(), p_renew: !!renew })),
    invite: async (email, redirectTo) => ok(await sb.auth.signInWithOtp({ email: String(email).trim().toLowerCase(), options: { emailRedirectTo: redirectTo, shouldCreateUser: true } })),
    magicLink: async (email, redirectTo) => ok(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, shouldCreateUser: true } })),
    listEventAdmins: async (eventId) => ok(await sb.from('event_admins').select('email,role,created_at').eq('event_id', eventId).order('created_at')),
    listAllEventAdmins: async () => ok(await sb.from('event_admins').select('event_id,email,role,created_at').order('created_at')),
    addEventAdmin: async (eventId, email, role) => ok(await sb.from('event_admins').insert({ event_id: eventId, email: String(email).trim().toLowerCase(), role: role || 'admin' })),
    updateEventAdminRole: async (eventId, email, role) => ok(await sb.from('event_admins').update({ role }).eq('event_id', eventId).eq('email', email)),
    listProgramAccess: async () => ok(await sb.from('program_access').select('program,email,role,created_at').order('created_at')),
    addProgramAccess: async (program, email, role) => ok(await sb.from('program_access').insert({ program: String(program).trim(), email: String(email).trim().toLowerCase(), role: role || 'viewer' })),
    updateProgramAccessRole: async (program, email, role) => ok(await sb.from('program_access').update({ role }).eq('program', program).eq('email', email)),
    removeProgramAccess: async (program, email) => ok(await sb.from('program_access').delete().eq('program', program).eq('email', email)),
    listSuperAdmins: async () => ok(await sb.from('admins').select('email,created_at').order('created_at')),
    addSuperAdmin: async (email) => ok(await sb.rpc('add_super_admin', { p_email: String(email).trim().toLowerCase() })),
    removeSuperAdmin: async (email) => ok(await sb.rpc('remove_super_admin', { p_email: email })),
    eventJudges: async (eventId) => ok(await sb.rpc('event_judges', { p_event_id: eventId })),
    removeEventAdmin: async (eventId, email) => ok(await sb.from('event_admins').delete().eq('event_id', eventId).eq('email', email)),
    listEvents: async () => ok(await sb.from('events').select('*').order('created_at', { ascending: false })),
    getCurrent: async () => { const d = ok(await sb.from('settings').select('current_event').eq('id', 1).maybeSingle()); return d ? d.current_event : null; },
    setCurrent: async (id) => ok(await sb.from('settings').update({ current_event: id }).eq('id', 1)),
    listJudges: async (eventId) => ok(await sb.from('judges').select('id,name,code,position,photo').eq('event_id', eventId).order('position')),
    createEvent: async (row) => ok(await sb.from('events').insert(row).select().single()),
    updateEvent: async (id, row) => ok(await sb.from('events').update({ ...row, updated_at: new Date().toISOString() }).eq('id', id)),
    syncJudges: async (eventId, judges, removedIds) => {
      if (removedIds.length) ok(await sb.from('judges').delete().in('id', removedIds));
      const existing = judges.filter((j) => j.id);
      for (const j of existing) ok(await sb.from('judges').update({ name: j.name, position: j.position, photo: j.photo || null }).eq('id', j.id));
      const fresh = judges.filter((j) => !j.id).map((j) => ({ event_id: eventId, name: j.name, position: j.position, photo: j.photo || null }));
      if (fresh.length) ok(await sb.from('judges').insert(fresh));
    },
    uploadLogo: async (path, blob) => {
      ok(await sb.storage.from('logos').upload(path, blob, { contentType: blob.type, upsert: true, cacheControl: '31536000' }));
      return sb.storage.from('logos').getPublicUrl(path).data.publicUrl;
    },
    requestEdit: async (code, teamId, note) => ok(await sb.rpc('request_edit', { p_code: code, p_team_id: teamId, p_note: note || '' })),
    listEditRequests: async (eventId) => ok(await sb.from('scores').select('id,judge_name,team_id,request_note,requested_at').eq('event_id', eventId).eq('edit_requested', true).order('requested_at')),
    resolveEdit: async (scoreId, approve) => ok(await sb.from('scores').update(approve ? { unlocked: true, edit_requested: false } : { edit_requested: false, request_note: '' }).eq('id', scoreId)),
    rawScores: async (eventId) => ok(await sb.from('scores').select('judge_name,team_id,vals,worthy,note,updated_at').eq('event_id', eventId).order('judge_name'))
  };
})();
