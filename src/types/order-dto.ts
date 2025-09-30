// Translated OrderDto from C# to TypeScript

export interface AddressDto {
  Line1?: string | null;
  Line2?: string | null;
  City?: string | null;
  State?: string | null;
  PostalCode?: string | null;
  Country?: string | null;
}

export interface CustomerDto {
  Id?: string | null;
  Email?: string | null;
  ShippingAddress?: AddressDto | null;
  BillingAddress?: AddressDto | null;
}

export interface ItemDto {
  LineNumber?: number | null;
  Sku?: string | null;
  Quantity?: number | null;
  Price?: number | null;
}

export interface OrderDto {
  OrderId?: string | null;
  Customer?: CustomerDto | null;
  Items: ItemDto[];
  Currency?: string | null;
  Total?: number | null;
  Status?: string | null;
  ErpRef?: string | null;
  // Use string for DateTimeOffset in ISO 8601 format
  LastUpdated: string;
}
