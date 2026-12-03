import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createSolanaRpc,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";

import { USDC_DECIMALS, USDC_MINT } from "@/lib/addresses";

/**
 * Builds an unsigned transfer of USDC or SOL from one of the user's wallets to
 * another (e.g. Phantom → the Privy wallet). The sending wallet shows it to the
 * user, signs and sends it; nothing here can sign.
 */

export type TransferAsset = "USDC" | "SOL";

// Read-only RPC through our server (/api/rpc): only the latest blockhash is needed.
const rpc = () => createSolanaRpc(`${window.location.origin}/api/rpc`);

export async function buildTransfer(params: {
  from: string;
  to: string;
  asset: TransferAsset;
  /** Human amount, e.g. 25 (USDC) or 0.02 (SOL). */
  amount: number;
}): Promise<Uint8Array> {
  const { from, to, asset, amount } = params;
  if (!(amount > 0)) throw new Error("Enter an amount above zero.");
  if (from === to) throw new Error("Pick a different wallet to send from.");

  const owner = createNoopSigner(address(from));
  const instructions: Instruction[] = [];
  if (asset === "SOL") {
    const lamports = BigInt(Math.round(amount * 1e9));
    instructions.push(getTransferSolInstruction({ source: owner, destination: address(to), amount: lamports }));
  } else {
    const mint = address(USDC_MINT);
    const [source] = await findAssociatedTokenPda({ owner: address(from), mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    const [destination] = await findAssociatedTokenPda({ owner: address(to), mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    // Creates the receiving USDC account if it doesn't exist yet (no-op otherwise); the sender pays its rent.
    instructions.push(getCreateAssociatedTokenIdempotentInstruction({ payer: owner, ata: destination, owner: address(to), mint }));
    instructions.push(
      getTransferCheckedInstruction({
        source,
        mint,
        destination,
        authority: owner,
        amount: BigInt(Math.round(amount * 10 ** USDC_DECIMALS)),
        decimals: USDC_DECIMALS,
      }),
    );
  }

  const { value: latest } = await rpc().getLatestBlockhash({ commitment: "confirmed" }).send();
  const tx = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(owner, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latest, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compileTransaction(m),
  );
  return new Uint8Array(getTransactionEncoder().encode(tx));
}
