export const SWISSPASS_CONSOLE_JS = `
window.renderState = (s, box) => {
  const rows = s.signIns.map((x) => '<tr><td class="tab">' + hms(x.at) + '</td><td>' + esc(x.name) + '</td><td>' + st(x.outcome) + '</td><td>' + esc(x.clientId) + '</td><td>' + esc(x.basket || '') + '</td></tr>' +
    (x.idTokenPayload ? '<tr><td></td><td colspan="4"><details><summary class="subtle">ID token (decoded) and profile fields sent</summary><pre>' + esc(pretty(x.idTokenHeader)) + '\\n' + esc(pretty(x.idTokenPayload)) + '</pre></details></td></tr>' : '')).join('');
  box.innerHTML = '<h2>Sign-ins</h2>' + (rows ? '<table><tr><th>Time</th><th>Person</th><th>Outcome</th><th>Client</th><th>Basket</th></tr>' + rows + '</table>' : '<p class="subtle">No sign-in yet.</p>') +
    '<h2 style="margin-top:16px">Demo people</h2><table><tr><th>Name</th><th>Birth date</th><th>Email</th><th>Phone</th></tr>' +
    s.personas.map((p) => '<tr><td>' + esc(p.given_name + ' ' + p.family_name) + (p.created ? ' <span class="st info">new</span>' : '') + '</td><td class="tab">' + esc(p.birthdate) + '</td><td>' + esc(p.email) + '</td><td class="tab">' + esc(p.phone_number) + '</td></tr>').join('') + '</table>' +
    '<p class="subtle">Issuer ' + esc(s.issuer) + ' · clients: ' + s.clients.map((c) => esc(c.id)).join(', ') + '. Plaza receives first name, last name, birth date, email and phone only; no travel cards.</p>';
};
`;
