// Pix "copia e cola" estático (padrão BR Code do Banco Central), para o modo taxa zero.
const field = (id, value) => id + String(value.length).padStart(2, '0') + value;
const plain = (s, max) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, max);

export function crc16(text) {
  let crc = 0xffff;
  for (const ch of text) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export function staticPix({ key, name, city, amount, txid }) {
  const body = field('00', '01')
    + field('26', field('00', 'br.gov.bcb.pix') + field('01', key))
    + field('52', '0000') + field('53', '986') + field('54', (amount / 100).toFixed(2)) + field('58', 'BR')
    + field('59', plain(name, 25) || 'ORGANIZADOR') + field('60', plain(city, 15) || 'BRASIL')
    + field('62', field('05', txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25))) + '6304';
  return body + crc16(body);
}
