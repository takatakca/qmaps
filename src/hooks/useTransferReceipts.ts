import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { TransferInitiationAttempt } from "@/components/account/OwnedTransferInitiation";

export type TransferIdentity = { id: string; placeId: string; currentOwnerId: string; requestedOwnerId: string };
export type TransferAttempt = { transfer: TransferIdentity; decision: "approve" | "reject"; note: string | null };
type ReceiptState<T> = [T, Dispatch<SetStateAction<T>>];

export const TransferReceiptContext = createContext<{
  decision: ReceiptState<TransferAttempt | null>;
  creation: ReceiptState<TransferInitiationAttempt | null>;
  decided: ReceiptState<ReadonlySet<string>>;
  revisions: ReadonlyMap<string | null, number>;
  invalidateAttribution: (placeId: string) => void;
} | null>(null);

export function useTransferReceipts() {
  return useContext(TransferReceiptContext);
}
