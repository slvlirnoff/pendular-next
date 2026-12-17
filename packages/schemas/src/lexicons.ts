/** The Lexicon files as data (for validation, and for anyone who serves them). */
import alert from '../lexicons/ch.pathworkstech.travel.alert.json' with { type: 'json' };
import companion from '../lexicons/ch.pathworkstech.travel.companion.json' with { type: 'json' };
import defs from '../lexicons/ch.pathworkstech.travel.defs.json' with { type: 'json' };
import pass from '../lexicons/ch.pathworkstech.travel.pass.json' with { type: 'json' };
import profile from '../lexicons/ch.pathworkstech.travel.profile.json' with { type: 'json' };
import ticket from '../lexicons/ch.pathworkstech.travel.ticket.json' with { type: 'json' };

export const LEXICONS = [defs, ticket, pass, profile, companion, alert];
