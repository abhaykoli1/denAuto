import { apiJson } from "@/lib/api/client";

export interface CafeItem {
  id: number;
  name: string;
  category: string;
  description: string | null;
  pricePaise: number;
  icon: string | null;
  isAvailable: boolean;
  sortOrder: number;
}

export interface CafeOrderLine {
  itemId: number;
  name: string;
  pricePaise: number;
  qty: number;
  lineTotalPaise: number;
}

export interface CafeOrder {
  id: number;
  memberId: number;
  memberName: string;
  items: CafeOrderLine[];
  totalPaise: number;
  status: "placed" | "preparing" | "served" | "cancelled";
  tableId: number | null;
  sessionId: number | null;
  note: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export async function listCafeItems(onlyAvailable = true): Promise<CafeItem[]> {
  return (await apiJson<CafeItem[]>(`/api/cafe/items${onlyAvailable ? "?available=1" : ""}`)) ?? [];
}

export async function listMyCafeOrders(): Promise<CafeOrder[]> {
  const data = await apiJson<{ rows: CafeOrder[] }>("/api/cafe/orders/mine?pageSize=50");
  return data?.rows ?? [];
}

export async function listOwnerCafeOrders(status?: string): Promise<CafeOrder[]> {
  const path = status ? `/api/owner/cafe/orders?status=${encodeURIComponent(status)}&pageSize=100` : "/api/owner/cafe/orders?pageSize=100";
  const data = await apiJson<{ rows: CafeOrder[] }>(path);
  return data?.rows ?? [];
}
