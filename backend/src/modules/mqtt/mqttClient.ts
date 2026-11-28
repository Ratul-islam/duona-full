import mqtt, { MqttClient } from "mqtt";
import { env } from "../../config/env.js";

export let mqttClient: MqttClient | undefined;

// What boards publish. `cmd` is included because older firmware reports some session events there;
// once the broker's ACLs stop boards publishing to `cmd` (see docs/mqtt.md) it can be dropped.
const SUBSCRIPTIONS = [
  "devices/+/events",
  "devices/+/status",
  "devices/+/cmd",
  "devices/+/reg",
  "devices/+/sync_result",
];

/** Connects to the broker. Incoming messages are handled by the mqtt plugin (one listener, see mqtt.ts). */
export function createMqttClient() {
  mqttClient = mqtt.connect(env.MQTT_URL, {
    username: env.MQTT_USER,
    password: env.MQTT_PASS,
    keepalive: 30,
    reconnectPeriod: 2000,
  });

  mqttClient.on("connect", () => {
    console.log("[MQTT] Client connected to broker");
    mqttClient!.subscribe(SUBSCRIPTIONS, { qos: 1 });
  });

  mqttClient.on("error", (err) => {
    console.error("[MQTT] error", err.message);
  });

  return mqttClient;
}

type Publisher = (topic: string, message: string, qos: 0 | 1) => boolean;

const brokerPublisher: Publisher = (topic, message, qos) => {
  if (!mqttClient?.connected) return false;
  mqttClient.publish(topic, message, { qos });
  return true;
};

let publisher: Publisher = brokerPublisher;

/** Tests swap this to capture commands instead of sending them. Pass null to restore the broker. */
export function setPublisher(next: Publisher | null) {
  publisher = next ?? brokerPublisher;
}

/**
 * Publishes to `devices/<deviceId>/<channel>`. `deviceId` must be the MAC address as stored on the Device,
 * never raw client input. Returns false when the broker is unreachable.
 */
export function publishToDevice(deviceId: string, payload: object, channel = "cmd", qos: 0 | 1 = 1) {
  return publisher(`devices/${deviceId}/${channel}`, JSON.stringify(payload), qos);
}
