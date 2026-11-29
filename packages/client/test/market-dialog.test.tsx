/** @jsxImportSource preact */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
  createWorld,
  quoteTrade,
} from '@poputnogo-vetra/core';
import type { GameData } from '@poputnogo-vetra/core';
import goods from '../public/data/goods.json';
import ports from '../public/data/ports.json';
import ship from '../public/data/ship.json';
import wind from '../public/data/wind.json';
import balance from '../public/data/balance.json';
import { formatSilver } from '../src/i18n/format';
import { TradeDialog } from '../src/ui/MarketScreen';

const data: GameData = {
  goods: goods.map((item) => GoodDefSchema.parse(item)),
  ports: ports.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: {
    cellKm: 1,
    width: 1,
    height: 1,
    originX: 0,
    originY: 0,
    bits: new Uint8Array([1]),
  },
};

afterEach(cleanup);

describe('trade dialog', () => {
  it('updates the total from quoteTrade when the quantity changes', () => {
    const state = createWorld(data, { seed: 5, playerName: 'Captain' });
    render(
      <TradeDialog
        state={state}
        portId="athens"
        goodId="wine"
        side="buy"
        onClose={() => {}}
        onTrade={() => {}}
      />,
    );
    fireEvent.input(screen.getByRole('spinbutton', { name: 'Количество' }), {
      target: { value: '10' },
    });
    const expected = quoteTrade(state, data, {
      portId: 'athens',
      goodId: 'wine',
      side: 'buy',
      qty: 10,
    });
    expect(expected.ok).toBe(true);
    expect(screen.getByTestId('trade-total').textContent).toContain(
      formatSilver(expected.total),
    );
    expect(
      screen.getByRole('button', { name: 'Купить' }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('disables purchase and explains when silver is insufficient', () => {
    const state = createWorld(data, { seed: 5, playerName: 'Captain' });
    state.player.silver = 1;
    render(
      <TradeDialog
        state={state}
        portId="athens"
        goodId="wine"
        side="buy"
        onClose={() => {}}
        onTrade={() => {}}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Купить' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe('Не хватает серебра');
  });

  it('maximum selects the largest affordable batch quote', () => {
    const state = createWorld(data, { seed: 5, playerName: 'Captain' });
    state.player.silver = 100;
    const expected = Array.from({ length: 100 }, (_, index) => index + 1)
      .filter(
        (qty) =>
          quoteTrade(state, data, {
            portId: 'athens',
            goodId: 'wine',
            side: 'buy',
            qty,
          }).ok,
      )
      .at(-1);
    expect(expected).toBeDefined();
    render(
      <TradeDialog
        state={state}
        portId="athens"
        goodId="wine"
        side="buy"
        onClose={() => {}}
        onTrade={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Максимум' }));
    expect(
      (
        screen.getByRole('spinbutton', {
          name: 'Количество',
        }) as HTMLInputElement
      ).value,
    ).toBe(String(expected));
  });
});
