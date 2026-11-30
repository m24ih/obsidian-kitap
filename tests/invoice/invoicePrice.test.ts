import { describe, expect, it } from 'vitest';
import { parseInvoicePages } from '../../src/invoice/parser';

const isbn = '9780441172719';
const parse = (headings: string, row: string, seller = 'kitapyurdu.com') => parseInvoicePages([
  [seller, `Barkod | Kitap Adı | ${headings}`, `${isbn} | Sentetik Kitap | ${row}`].join('\n'),
]).books[0];

describe('invoice paid price per copy', () => {
  const archiveHeader = 'Açıklama\tMiktar Birim Fiyat\tİsk.Oranı\tKDV Oranı\tTutar';
  const archiveBook = (row: string, header = archiveHeader) => parseInvoicePages([
    ['kitapyurdu.com', header, `${isbn} Sample Book\t${row}`].join('\n'),
  ]).books[0];

  it('maps merged Kitapyurdu headings, decimal quantity and an omitted blank VAT cell', () => {
    const books = parseInvoicePages([[
      'Kitapyurdu e-Arşiv Fatura', archiveHeader,
      `${isbn} Sample Book\t1,0\t30,25 TL\t%0,00\t30,25 TL`,
      '9780141182803 Kargo Ücreti\t1,0\t10,00 TL\t%0,00\t10,00 TL',
      'Kargo Ücreti\t1,0\t10,00 TL\t%0,00\t10,00 TL',
    ].join('\n')]).books;
    expect(books).toEqual([{ isbn, title: 'Sample Book', price: '30,25 TL' }]);
  });

  it('validates quantity and totals in the merged layout, including explicit zero VAT', () => {
    expect(archiveBook('2,0\t30,25 TL\t%0,00\t60,50 TL')?.price).toBe('30,25 TL');
    expect(archiveBook('1,0\t30,25 TL\t%0,00\t%0,00\t30,25 TL')?.price).toBe('30,25 TL');
    expect(parse('Adet | Birim Fiyat (TRY) | İndirim Tutarı (TRY) | Net Tutar (TRY)',
      '2,0 | 250.00 | 100.00 | 400.00', 'D&R E-Fatura')?.price).toBe('200.00 TRY');
  });

  it.each([
    '1,0\t30,25 TL\t%10,00\t27,22 TL', // Missing VAT or missing discount cannot be distinguished.
    '1,0\t30,25 TL\t%0,00\t%10,00\t30,25 TL',
    '1,0\t30,25 TL\t30,25 TL',
    '1,0\t30,25 TL\t%0,00\t%0,00\t%0,00\t30,25 TL',
    '1,0\t30,25 TL\t0,00 TL\t30,25 TL',
    '1,0\t30,25 TL\t%0,00\t60,50 TL',
    '1,5\t30,25 TL\t%0,00\t30,25 TL',
    '0,0\t30,25 TL\t%0,00\t30,25 TL',
    '1,0\t30,25 TL\t%0,00\t30,25 EUR',
  ])('omits ambiguous or inconsistent merged-layout price: %s', (row) => {
    expect(archiveBook(row)).toEqual({ isbn, title: 'Sample Book' });
  });

  it('does not infer missing VAT cells in other column layouts', () => {
    expect(archiveBook('1,0\t30,25 TL\t%0,00\t30,25 TL',
      'Açıklama\tMiktar Birim Fiyat\tKDV Oranı\tİsk.Oranı\tTutar')?.price).toBeUndefined();
  });

  it('extracts Kitapyurdu net row amount, divides quantity and preserves Turkish currency/decimals', () => {
    expect(parse('Miktar | Birim Fiyat | İskonto Oranı | İskonto Tutarı | Mal / Hizmet Tutarı',
      '2 Adet | 1.000,00 TL | %20 | 400,00 TL | 1.600,00 TL')).toEqual({ isbn, title: 'Sentetik Kitap', price: '800,00 TL' });
  });

  it('extracts a D&R row and takes column currency, without treating gross unit price as paid price', () => {
    expect(parse('Adet | Birim Fiyat (TRY) | İndirim Tutarı (TRY) | Net Tutar (TRY)',
      '2 | 250.00 | 100.00 | 400.00', 'D&R E-Fatura')?.price).toBe('200.00 TRY');
  });

  it.each([
    ['Birim Fiyat', '135,95 ₺', '135,95 ₺'],
    ['Birim Fiyat (EUR)', '1.234,56', '1.234,56 EUR'],
    ['Miktar | Tutar', '2 | $1,234.56', '617.28 $'],
    ['Miktar | Tutar', '2 | 0,00 TL', '0,00 TL'],
    ['Miktar | Net Birim Fiyat | Net Tutar', '2 | 90,00 TL | 180,00 TL', '90,00 TL'],
    ['Miktar | Birim Fiyat | KDV Oranı | KDV Tutarı | Mal/Hizmet Tutarı', '1 | 90,00 TL | %0 | 0,00 TL | 90,00 TL', '90,00 TL'],
    ['Miktar | Birim Fiyat (TL) | Tutar (TL)', '1 Adet | 125 | 125', '125 TL'],
  ])('preserves a safe monetary value: %s', (headings, row, price) => {
    expect(parse(headings, row)?.price).toBe(price);
  });

  it.each([
    ['Miktar | Birim Fiyat | Tutar', '1 | 100,00 TL | 200,00 TL'],
    ['Miktar | Birim Fiyat | İskonto Oranı | Tutar', '2 | 100,00 TL | %20 | 200,00 TL'],
    ['Miktar | Birim Fiyat | İskonto Oranı | İskonto Tutarı | Tutar', '2 | 100,00 TL | %20 | 10,00 TL | 160,00 TL'],
    ['Miktar | Birim Fiyat | İndirim', '2 | 100,00 TL | %20'],
    ['Miktar | Birim Fiyat | İskonto Oranı', '1 | 100,00 TL | %20'],
    ['Miktar | Tutar', '3 | 100,00 TL'],
    ['Miktar | Tutar', '0 | 100,00 TL'],
    ['Miktar | Tutar', '1,5 | 100,00 TL'],
    ['Miktar | Tutar', '1.000 | 100,00 TL'],
    ['Miktar | Tutar', '1,000 | 100,00 TL'],
    ['Miktar | Tutar', '2 | 100,00'],
    ['Miktar | Birim Fiyat (TRY) | Tutar', '2 | 100.00 EUR | 200.00 EUR'],
    ['Miktar | Birim Fiyat | Tutar', '2 | 100,00 TL | 200,00 EUR'],
    ['Miktar | Tutar', '1 | 100,00 TL 200,00 TL'],
    ['Miktar | Tutar', '1 | -100,00 TL'],
    ['Miktar | Tutar', '1 | 1.23,45 TL'],
    ['Miktar | Tutar', '1 | 100,1234 TL'],
    ['Miktar | Tutar', '1 | NaN TL'],
    ['Miktar | Tutar', '1 | 100,00 TL | 200,00 TL'],
    ['Miktar | Birim Fiyat | KDV Oranı | Tutar', '1 | 100,00 TL | %10 | 100,00 TL'],
    ['Miktar | Birim Fiyat | İskonto Oranı | Tutar', '1 | 100,00 TL | %120 | 0,00 TL'],
    ['Miktar | İskonto Oranı | Tutar', '1 | %20 | 100,00 TL'],
    ['Miktar | Birim Fiyat | Birim Fiyat', '1 | 100,00 TL | 200,00 TL'],
    ['Miktar | Tutar | Net Tutar', '1 | 100,00 TL | 200,00 TL'],
  ])('omits ambiguous or inconsistent price: %s / %s', (headings, row) => {
    expect(parse(headings, row)).toEqual({ isbn, title: 'Sentetik Kitap' });
  });

  it('never takes shipping, invoice discount or total as the book price', () => {
    const books = parseInvoicePages([[
      'kitapyurdu.com', 'Barkod | Kitap Adı | Miktar | Birim Fiyat | Tutar',
      `${isbn} | Sentetik Kitap | 1 | 125,00 TL | 125,00 TL`,
      '9780141182803 | Kargo Ücreti | 1 | 30,00 TL | 30,00 TL',
      'İndirim | 10,00 TL', 'Genel Toplam | 145,00 TL',
      '9780261103573 | Other book | 1 | 999,00 TL | 999,00 TL',
    ].join('\n')]).books;
    expect(books).toEqual([{ isbn, title: 'Sentetik Kitap', price: '125,00 TL' }]);
  });

  it('omits conflicting purchase prices for repeated ISBNs and retains identical page copies', () => {
    const page = ['D&R', 'Barkod | Kitap Adı | Birim Fiyat', `${isbn} | Sentetik Kitap | 125,00 TL`].join('\n');
    expect(parseInvoicePages([page, page]).books[0].price).toBe('125,00 TL');
    expect(parseInvoicePages([page, page.replace('125,00', '150,00'), page]).books[0].price).toBeUndefined();
  });
});
