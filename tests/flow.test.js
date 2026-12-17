import { expect } from "chai";
import request from "supertest";
import app from "../src/app.js";
import { createAdmin, createCustomer, createDriver, validOrderBody, VALID_ORDER_TOTAL } from "./helpers/factories.js";
import { expectError, expectOrder, expectDelivery } from "./helpers/assertions.js";
import { pngBuffer, PNG, fileExists } from "./helpers/files.js";
import { ORDER_STATUS, DELIVERY_STATUS, DOCUMENT_TYPES } from "../src/constants/index.js";

// Flujo principal de punta a punta: un envío (pedido + entrega) desde que se crea hasta que se entrega.
describe("Flujo principal de un envío", () => {
  it("el cliente crea el pedido → el admin asigna un repartidor → el repartidor lo entrega y sube el comprobante → el cliente lo sigue", async () => {
    const admin = await createAdmin();
    const customer = await createCustomer();
    const driver = await createDriver();

    // 1) El cliente crea el pedido
    const created = await request(app).post("/api/orders").set("Cookie", customer.cookie).send(validOrderBody());
    expect(created.status).to.equal(201);
    expectOrder(created.body.payload);
    expect(created.body.payload).to.include({ status: ORDER_STATUS.CREATED, total: VALID_ORDER_TOTAL, customer: customer.id });
    const orderId = created.body.payload.id;

    // 2) El admin ve el pedido en el listado y le asigna un repartidor
    const list = await request(app).get("/api/orders?status=created").set("Cookie", admin.cookie);
    expect(list.body.data.map((order) => order.id)).to.include(orderId);

    const assignment = await request(app).post("/api/deliveries").set("Cookie", admin.cookie).send({ orderId, driverId: driver.id });
    expect(assignment.status).to.equal(201);
    expectDelivery(assignment.body.payload);
    const deliveryId = assignment.body.payload.id;

    // 3) El repartidor ve su entrega y no puede saltearse pasos
    const mine = await request(app).get("/api/deliveries").set("Cookie", driver.cookie);
    expect(mine.body.data.map((delivery) => delivery.id)).to.deep.equal([deliveryId]);

    const skipped = await request(app).patch(`/api/deliveries/${deliveryId}/status`).set("Cookie", driver.cookie).send({ status: DELIVERY_STATUS.DELIVERED });
    expectError(skipped, 400, "INVALID_DELIVERY_STATUS");

    // 4) El repartidor actualiza el estado paso a paso
    for (const status of [DELIVERY_STATUS.PICKED_UP, DELIVERY_STATUS.IN_TRANSIT, DELIVERY_STATUS.DELIVERED]) {
      const update = await request(app).patch(`/api/deliveries/${deliveryId}/status`).set("Cookie", driver.cookie).send({ status });
      expect(update.status).to.equal(200);
      expect(update.body.payload.status).to.equal(status);
    }

    // 5) El repartidor sube el comprobante de entrega
    const proof = await request(app).post(`/api/orders/${orderId}/proof`).set("Cookie", driver.cookie).attach("proof", pngBuffer(), PNG);
    expect(proof.status).to.equal(201);
    expect(proof.body.payload.proofs).to.have.lengthOf(1);
    expect(proof.body.payload.proofs[0].type).to.equal(DOCUMENT_TYPES.DELIVERY_PROOF);
    expect(fileExists(proof.body.payload.proofs[0].path)).to.equal(true);

    // 6) El cliente ve el pedido entregado, con su comprobante y la línea de tiempo completa
    const finalOrder = await request(app).get(`/api/orders/${orderId}`).set("Cookie", customer.cookie);
    expect(finalOrder.body.payload.status).to.equal(ORDER_STATUS.DELIVERED);
    expect(finalOrder.body.payload.proofs).to.have.lengthOf(1);

    const tracking = await request(app).get(`/api/orders/${orderId}/tracking`).set("Cookie", customer.cookie);
    expect(tracking.body.payload.status).to.equal(ORDER_STATUS.DELIVERED);
    expect(tracking.body.payload.delivery).to.deep.equal({ id: deliveryId, status: DELIVERY_STATUS.DELIVERED });
    expect(tracking.body.payload.history.map((event) => event.status)).to.deep.equal(["created", "assigned", "picked_up", "in_transit", "delivered"]);

    // 7) Una entrega ya entregada no puede volver atrás
    const back = await request(app).patch(`/api/deliveries/${deliveryId}/status`).set("Cookie", admin.cookie).send({ status: DELIVERY_STATUS.ASSIGNED });
    expectError(back, 400, "INVALID_DELIVERY_STATUS");
  });
});
