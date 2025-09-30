// Refactored OrderEventDto (single event)
// Fields: Id (GUID), Payload (OrderDto placeholder), Method (string), Timestamp (datetimeoffset)

import { OrderDto } from './order-dto';

export interface OrderEventDto {
  Id: string; // GUID
  Payload: OrderDto; // concrete OrderDto
  Method: string; // e.g. 'Create', 'Update', 'Ship', 'Cancel'
  Timestamp: string; // ISO 8601 with offset (datetimeoffset)
}

// Simple GUID check (matches 8-4-4-4-12 hex format)
const GUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Runtime guard to validate a plain object is the new OrderEventDto
export function isOrderEventDto(obj: any): obj is OrderEventDto {
  if (!obj || typeof obj !== 'object') return false;
  if (typeof obj.Id !== 'string' || !GUID_REGEX.test(obj.Id)) return false;
  if (!('Payload' in obj)) return false; // Payload must be present
  // Validate that Payload.OrderId is a non-empty, non-whitespace string
  const payload = (obj as any).Payload;
  if (!payload || typeof payload !== 'object') return false;
  if (typeof payload.OrderId !== 'string' || payload.OrderId.trim() === '') return false;
  if (typeof obj.Method !== 'string' || obj.Method.trim() === '') return false;
  if (typeof obj.Timestamp !== 'string' || isNaN(Date.parse(obj.Timestamp))) return false;
  return true;
}
