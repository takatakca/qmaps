import { useLocation } from "react-router-dom";
import MerchantContentEditor, { type MerchantContentTarget } from "@/components/merchant/MerchantContentEditor";

export default function MerchantCTA() {
  const state = useLocation().state as { merchantAction?: MerchantContentTarget } | null;
  return <MerchantContentEditor kind="action" target={state?.merchantAction} />;
}
