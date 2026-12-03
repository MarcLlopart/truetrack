import "server-only";

import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type AddressesByLookupTableAddress,
  type Base64EncodedWireTransaction,
  type Blockhash,
  type Instruction,
} from "@solana/kit";

import { JupiterBusyError, JupiterError, jupiterSlot, retryAfterSeconds } from "./jupiter";
import { rpcUrl } from "./solana";

/**
 * Unsigned swap transactions for Solana Actions (Blinks), built from Jupiter's
 * Router API: GET /swap/v2/build returns raw instructions; we assemble a v0
 * transaction with the user as fee payer, size its compute budget by
 * simulation, and return it unsigned. The user's wallet signs and sends it.
 * Docs: https://developers.jup.ag/docs/swap/build
 *
 * The Router path is used (not /order + /execute) because a Blink client sends
 * the signed transaction itself; Jupiter's /execute step never runs there.
 */

const BUILD_URL = "https://api.jup.ag/swap/v2/build";
const COMPUTE_BUDGET_PROGRAM = address("ComputeBudget111111111111111111111111111111");
const COMPUTE_UNIT_LIMIT_MAX = 1_400_000;

interface ApiAccount {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

interface ApiInstruction {
  programId: string;
  accounts: ApiAccount[];
  data: string;
}

interface BuildResponse {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  slippageBps: number;
  priceImpactPct?: string;
  routePlan: { swapInfo: { label: string } }[];
  computeBudgetInstructions: ApiInstruction[];
  setupInstructions: ApiInstruction[];
  swapInstruction: ApiInstruction;
  cleanupInstruction: ApiInstruction | null;
  otherInstructions: ApiInstruction[];
  tipInstruction: ApiInstruction | null;
  addressesByLookupTableAddress: Record<string, string[]> | null;
  blockhashWithMetadata: { blockhash: number[]; lastValidBlockHeight: number };
  error?: string;
}

const base64 = getBase64Encoder();

function toInstruction(ix: ApiInstruction): Instruction {
  return {
    programAddress: address(ix.programId),
    accounts: ix.accounts.map((a) => ({
      address: address(a.pubkey),
      role:
        a.isSigner && a.isWritable
          ? AccountRole.WRITABLE_SIGNER
          : a.isSigner
            ? AccountRole.READONLY_SIGNER
            : a.isWritable
              ? AccountRole.WRITABLE
              : AccountRole.READONLY,
    })),
    data: new Uint8Array(base64.encode(ix.data)),
  };
}

function computeUnitLimit(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 0x02; // SetComputeUnitLimit
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data };
}

function compile(
  instructions: Instruction[],
  feePayer: Address,
  lifetime: { blockhash: Blockhash; lastValidBlockHeight: bigint },
  alts: AddressesByLookupTableAddress,
): Base64EncodedWireTransaction {
  const tx = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, alts),
    (m) => setTransactionMessageFeePayer(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => compileTransaction(m),
  );
  // Unsigned: the fee payer's signature slot is left empty for the wallet.
  return getBase64EncodedWireTransaction(tx);
}

export interface BuiltSwap {
  /** Base64 wire transaction, unsigned. */
  transaction: string;
  inAmount: string;
  outAmount: string;
  /** Minimum received after slippage, in output base units. */
  minOut: string;
  slippageBps: number;
  route: string;
  /** Simulation result on the user's current balances; null when it passed. */
  simulationError: string | null;
}

export async function buildSwapTransaction(params: {
  inputMint: string;
  outputMint: string;
  amount: string;
  taker: string;
  slippageBps: number;
}): Promise<BuiltSwap> {
  const url = new URL(BUILD_URL);
  url.searchParams.set("inputMint", params.inputMint);
  url.searchParams.set("outputMint", params.outputMint);
  url.searchParams.set("amount", params.amount);
  url.searchParams.set("taker", params.taker);
  url.searchParams.set("slippageBps", String(params.slippageBps));
  const headers: Record<string, string> = { accept: "application/json" };
  const key = process.env.JUPITER_API_KEY?.trim();
  if (key) headers["x-api-key"] = key;

  await jupiterSlot();
  const res = await fetch(url, { headers, cache: "no-store" });
  if (res.status === 429) throw new JupiterBusyError(retryAfterSeconds(res));
  const build = (await res.json().catch(() => null)) as BuildResponse | null;
  if (!res.ok || !build?.swapInstruction) {
    throw new JupiterError(build?.error ?? `Jupiter /build failed with HTTP ${res.status}`, res.status);
  }

  const feePayer = address(params.taker);
  const instructions = [
    ...build.setupInstructions.map(toInstruction),
    toInstruction(build.swapInstruction),
    ...(build.cleanupInstruction ? [toInstruction(build.cleanupInstruction)] : []),
    ...build.otherInstructions.map(toInstruction),
    ...(build.tipInstruction ? [toInstruction(build.tipInstruction)] : []),
  ];
  const lifetime = {
    blockhash: getBase58Decoder().decode(Uint8Array.from(build.blockhashWithMetadata.blockhash)) as Blockhash,
    lastValidBlockHeight: BigInt(build.blockhashWithMetadata.lastValidBlockHeight),
  };
  const alts: AddressesByLookupTableAddress = Object.fromEntries(
    Object.entries(build.addressesByLookupTableAddress ?? {}).map(([k, v]) => [address(k), v.map((a) => address(a))]),
  );

  // Simulate with the max limit to size the compute budget, as Jupiter's docs do.
  // Simulation also shows whether the wallet can afford the swap right now.
  const rpc = createSolanaRpc(rpcUrl());
  const probe = compile([computeUnitLimit(COMPUTE_UNIT_LIMIT_MAX), ...instructions], feePayer, lifetime, alts);
  let units = COMPUTE_UNIT_LIMIT_MAX;
  let simulationError: string | null = null;
  try {
    const sim = await rpc
      .simulateTransaction(probe, { encoding: "base64", commitment: "confirmed", replaceRecentBlockhash: true, sigVerify: false })
      .send();
    if (sim.value.err) {
      simulationError = JSON.stringify(sim.value.err, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    } else if (sim.value.unitsConsumed) {
      units = Math.min(Math.ceil(Number(sim.value.unitsConsumed) * 1.2), COMPUTE_UNIT_LIMIT_MAX);
    }
  } catch {
    // RPC trouble: keep the max limit; the wallet will simulate again before signing.
  }

  const transaction = compile(
    [computeUnitLimit(units), ...build.computeBudgetInstructions.map(toInstruction), ...instructions],
    feePayer,
    lifetime,
    alts,
  );

  return {
    transaction,
    inAmount: build.inAmount,
    outAmount: build.outAmount,
    minOut: build.otherAmountThreshold,
    slippageBps: build.slippageBps,
    route: [...new Set(build.routePlan.map((r) => r.swapInfo.label))].join(", "),
    simulationError,
  };
}
