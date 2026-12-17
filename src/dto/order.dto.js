import { toFileDTO } from "./file.dto.js";

export const toOrderItemDTO = (item) => ({
  name: item.name,
  quantity: item.quantity,
  price: item.price,
});

export const toOrderDTO = (order) => {
  if (!order) return null;

  return {
    id: order._id ?? order.id,
    customer: order.customer,
    items: order.items.map(toOrderItemDTO),
    deliveryAddress: order.deliveryAddress,
    total: order.total,
    status: order.status,
    priority: order.priority,
    proofs: (order.proofs ?? []).map(toFileDTO),
    createdAt: order.createdAt,
  };
};

// Seguimiento del pedido. De la entrega solo se muestra su id y estado (no el repartidor).
export const toTrackingDTO = ({ order, delivery }) => ({
  orderId: order._id ?? order.id,
  status: order.status,
  priority: order.priority,
  deliveryAddress: order.deliveryAddress,
  delivery: delivery ? { id: delivery._id ?? delivery.id, status: delivery.status } : null,
  history: (order.history ?? []).map(({ status, at }) => ({ status, at })),
});
