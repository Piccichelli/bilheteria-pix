import { config } from '../config.js';
import { mercadopago } from './mercadopago.js';
import { simulated } from './simulated.js';

const providers = { mercadopago, ...(!config.production && { simulated }) };
export const provider = (name) => providers[name];
/** Quem recebe os novos pagamentos automáticos; null = não configurado. */
export const autoProvider = () => (config.mpToken ? 'mercadopago' : config.production ? null : 'simulated');
