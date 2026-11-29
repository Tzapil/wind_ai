/** Finds a cargo and food load that fits the hold and uses the resulting speed. */
export function planLoad(ship, shipDef, balance, unloadedDays, cargoQty, overloadMultiplier) {
  const existingCargo = ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const roomForFood = shipDef.hold - existingCargo - ship.provisions - cargoQty;
  if (roomForFood < 0) return null;
  const unloadedFactor = overloadMultiplier(ship, shipDef, balance);
  let provisions = 0;
  while (provisions <= roomForFood) {
    const loadedShip = {
      ...ship,
      provisions: ship.provisions + provisions,
      cargo: [{ qty: existingCargo + cargoQty }],
    };
    const days = unloadedDays * unloadedFactor /
      overloadMultiplier(loadedShip, shipDef, balance);
    const needed = Math.max(0,
      Math.ceil(days * ship.crew * (1 + balance.voyageProvisionReserve) / 10) - ship.provisions);
    if (needed <= provisions) return { days, provisions };
    provisions = needed;
  }
  return null;
}
