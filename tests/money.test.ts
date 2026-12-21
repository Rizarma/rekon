import { describe, expect, it } from 'vitest';

import {
  addMoney,
  formatMinor,
  formatMoney,
  formatSignedMoney,
  formatUnsignedMoney,
  money,
  parseMoney,
} from '../src/model';

describe('parseMoney', () => {
  it('membaca 1,234.50 dan 1.234,50 sebagai nilai yang sama', () => {
    const us = parseMoney('1,234.50', 'USD');
    const id = parseMoney('1.234,50', 'USD');

    expect(us).toEqual({ minor: 123450, currency: 'USD' });
    expect(id).toEqual(us);
  });

  it('menjaga presisi tanpa floating point loss', () => {
    expect(parseMoney('2,675.00', 'USD')?.minor).toBe(267500);
    expect(parseMoney('1.005,00', 'IDR')?.minor).toBe(100500);
    expect(parseMoney('9.876.543.210,98', 'IDR')?.minor).toBe(987654321098);
  });

  it('membedakan pemisah ribuan dan desimal dari pola angkanya', () => {
    expect(parseMoney('1,000', 'IDR')?.minor).toBe(100000);
    expect(parseMoney('1.000', 'IDR')?.minor).toBe(100000);
    expect(parseMoney('1,5', 'IDR')?.minor).toBe(150);
    expect(parseMoney('1500', 'IDR')?.minor).toBe(150000);
    expect(parseMoney('0', 'IDR')?.minor).toBe(0);
  });

  it('membaca tanda minus di depan, di belakang, dan dalam kurung', () => {
    expect(parseMoney('-1.234,50', 'IDR')?.minor).toBe(-123450);
    expect(parseMoney('1.234,50-', 'IDR')?.minor).toBe(-123450);
    expect(parseMoney('(1,234.50)', 'USD')?.minor).toBe(-123450);
    expect(parseMoney('+50.00', 'USD')?.minor).toBe(5000);
  });

  it('menolak angka pecahan yang tidak masuk akal atau melebihi presisi mata uang', () => {
    expect(parseMoney('', 'IDR')).toBeNull();
    expect(parseMoney('abc', 'IDR')).toBeNull();
    expect(parseMoney('1,23,456.00', 'IDR')).toBeNull();
    expect(parseMoney('1.234.56', 'IDR')).toBeNull();
    expect(parseMoney('1,234.567', 'IDR')).toBeNull();
    expect(parseMoney('1.234,567', 'IDR')).toBeNull();
    expect(parseMoney('12,3456', 'IDR')).toBeNull();
    expect(parseMoney('--5', 'IDR')).toBeNull();
    expect(parseMoney('.50', 'IDR')).toBeNull();
    expect(parseMoney('5.', 'IDR')).toBeNull();
    expect(parseMoney('1e5', 'IDR')).toBeNull();
  });

  it('mengikuti jumlah digit desimal mata uang dan memakai IDR sebagai bawaan', () => {
    expect(parseMoney('1,234.50')).toEqual({ minor: 123450, currency: 'IDR' });
    expect(parseMoney('1,234', 'JPY')).toEqual({ minor: 1234, currency: 'JPY' });
    expect(parseMoney('1,234.50', 'JPY')).toBeNull();
  });

  it('menolak nominal di luar batas bilangan bulat aman', () => {
    expect(parseMoney('90.071.992.547.400,95', 'IDR')?.minor).toBe(9007199254740095);
    expect(parseMoney('90.071.992.547.410,00', 'IDR')).toBeNull();
  });
});

describe('Money', () => {
  it('hanya menerima bilangan bulat satuan terkecil', () => {
    expect(money(123450, 'idr')).toEqual({ minor: 123450, currency: 'IDR' });
    expect(() => money(12.5)).toThrow();
  });

  it('menjumlahkan hanya untuk mata uang yang sama', () => {
    expect(addMoney(money(1000), money(-250))).toEqual({ minor: 750, currency: 'IDR' });
    expect(() => addMoney(money(1, 'IDR'), money(1, 'USD'))).toThrow();
  });

  it('memformat nominal BigInt dengan pemisah Indonesia', () => {
    expect(formatMinor(123450n, 'IDR')).toBe('Rp1.234,50');
    expect(formatMinor(-123450n, 'IDR')).toBe('-Rp1.234,50');
    expect(formatMinor(123450n, 'USD')).toBe('USD 1.234,50');
    expect(formatMinor(1234n, 'JPY')).toBe('JPY 1.234');
  });

  it('memformat nominal BigInt di luar batas bilangan aman tanpa pembulatan', () => {
    expect(formatMinor(18014398509481982n, 'IDR')).toBe('Rp180.143.985.094.819,82');
    expect(formatMinor(-18014398509481982n, 'IDR')).toBe('-Rp180.143.985.094.819,82');
    expect(formatMinor(9007199254740991n, 'IDR')).toBe('Rp90.071.992.547.409,91');
    expect(formatMinor(12345678901234567890n, 'USD')).toBe('USD 123.456.789.012.345.678,90');
  });

  it('memformat nominal dengan pemisah Indonesia', () => {
    expect(formatMoney(money(123450))).toBe('Rp1.234,50');
    expect(formatMoney(money(-100000000))).toBe('-Rp1.000.000,00');
    expect(formatMoney(money(123450, 'USD'))).toBe('USD 1.234,50');
    expect(formatMoney(money(1234, 'JPY'))).toBe('JPY 1.234');
    expect(formatSignedMoney(money(5000))).toBe('+Rp50,00');
    expect(formatSignedMoney(money(-5000))).toBe('-Rp50,00');
    expect(formatSignedMoney(money(0))).toBe('Rp0,00');
    expect(formatUnsignedMoney(money(-5000))).toBe('Rp50,00');
  });
});
