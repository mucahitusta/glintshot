import { describe, expect, it } from 'vitest'
import { renderFileName } from '@shared/filename'

const date = new Date(2026, 11, 6, 9, 5, 7)

describe('renderFileName', () => {
  it('renders date tokens with padding', () => {
    expect(renderFileName('Glintshot_{yyyy}-{MM}-{dd}_{HH}-{mm}-{ss}', { date })).toBe('Glintshot_2026-12-06_09-05-07')
  })
  it('supports {date} {time} {mode} {counter} and keeps unknown tokens', () => {
    expect(renderFileName('{date}_{time}_{mode}_{counter}_{nope}', { date, mode: 'region', counter: 4 })).toBe('2026-12-06_09-05-07_region_004_{nope}')
  })
  it('strips characters illegal on Windows', () => {
    expect(renderFileName('a<b>c:d"e/f\\g|h?i*j', { date })).toBe('a_b_c_d_e_f_g_h_i_j')
  })
  it('falls back when the template renders empty', () => {
    expect(renderFileName('...', { date })).toBe('Glintshot_2026-12-06_09-05-07')
  })
})
