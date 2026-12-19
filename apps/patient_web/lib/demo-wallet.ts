import seed from "@medivault/health-domain/seed";
import type { Wallet } from "@medivault/health-domain/model";

const storageKey = "medivault-wallet-v1";
export async function readWallet(): Promise<Wallet> {
  const raw = localStorage.getItem(storageKey);
  return raw
    ? { ...structuredClone(seed), ...JSON.parse(raw) }
    : (structuredClone(seed) as Wallet);
}
export function writeWallet(wallet: Wallet) {
  localStorage.setItem(storageKey, JSON.stringify(wallet));
}
