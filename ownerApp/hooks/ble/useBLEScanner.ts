import { useState, useEffect, useRef } from "react";
import { Platform, PermissionsAndroid, Linking } from "react-native";
import { showAlert } from "../../src/ui/app/appAlert";
import { State } from "react-native-ble-plx";
import { useRouter } from "expo-router";
import { bleManager, isBoardService } from "../../src/ble/bleManager";

export type ScannedDevice = {
  id: string;
  name: string | null;
  rssi: number | null;
  /** Advertises the board's setup service. */
  isBoard: boolean;
};

const SCAN_DURATION_MS = 12000;
// Larger packets so the Wi-Fi line fits in one write.
const REQUESTED_MTU = 185;

export function useBLEScanner() {
  const router = useRouter();
  const [isScanning, setIsScanning] = useState(false);
  const [isBluetoothOn, setIsBluetoothOn] = useState(false);
  const [devices, setDevices] = useState<ScannedDevice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connectingId, setConnectingId] = useState<string | null>(null);

  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Monitor Bluetooth Adapter State
  useEffect(() => {
    const subscription = bleManager.onStateChange((state) => {
      setIsBluetoothOn(state === State.PoweredOn);
      if (state === State.PoweredOff) {
        setError("Bluetooth is turned off. Please enable it to scan.");
        stopScan();
      } else if (state === State.PoweredOn) {
        setError(null);
      }
    }, true);

    return () => {
      subscription.remove();
      stopScan();
    };
  }, []);

  const requestPermissions = async (): Promise<boolean> => {
    if (Platform.OS === "ios") {
      return true; // iOS asks for Bluetooth permission on first use
    }

    try {
      if ((Platform.Version as number) >= 31) {
        const statuses = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        ]);

        const scanGranted = statuses["android.permission.BLUETOOTH_SCAN"] === PermissionsAndroid.RESULTS.GRANTED;
        const connectGranted = statuses["android.permission.BLUETOOTH_CONNECT"] === PermissionsAndroid.RESULTS.GRANTED;

        if (statuses["android.permission.BLUETOOTH_SCAN"] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          showSettingsAlert("Bluetooth permissions are permanently denied. Please enable them in Settings.");
          return false;
        }

        return scanGranted && connectGranted;
      } else {
        const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
        if (status === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          showSettingsAlert("Location permission is required for BLE scanning. Please enable it in Settings.");
          return false;
        }
        return status === PermissionsAndroid.RESULTS.GRANTED;
      }
    } catch {
      return false;
    }
  };

  const showSettingsAlert = (message: string) => {
    showAlert("Permissions Required", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Open Settings", onPress: () => Linking.openSettings() },
    ]);
  };

  const startScan = async () => {
    setError(null);

    const state = await bleManager.state();
    if (state !== State.PoweredOn) {
      setError("Bluetooth must be powered on to scan.");
      return;
    }

    const hasPermission = await requestPermissions();
    if (!hasPermission) {
      setError("Missing required permissions to scan.");
      return;
    }

    setDevices([]);
    setIsScanning(true);

    // Unfiltered, so a board that doesn't advertise its service can still be found under "show all".
    bleManager.startDeviceScan(null, null, (scanError, device) => {
      if (scanError) {
        setIsScanning(false);
        if (scanError.message.includes("cancelled")) return;
        setError(`Scan failed: ${scanError.message}`);
        return;
      }
      if (!device?.name) return;

      const isBoard = !!device.serviceUUIDs?.some(isBoardService);
      setDevices((prev) => {
        const existing = prev.find((d) => d.id === device.id);
        if (!existing) return [...prev, { id: device.id, name: device.name, rssi: device.rssi, isBoard }];
        if (isBoard && !existing.isBoard) return prev.map((d) => (d.id === device.id ? { ...d, isBoard } : d));
        return prev;
      });
    });

    if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
    scanTimeoutRef.current = setTimeout(() => {
      stopScan();
    }, SCAN_DURATION_MS);
  };

  const stopScan = () => {
    bleManager.stopDeviceScan();
    setIsScanning(false);
    if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
  };

  const connectToDevice = async (deviceId: string) => {
    try {
      stopScan();
      setConnectingId(deviceId);
      setError(null);

      const connectedDevice = await bleManager.connectToDevice(deviceId, { requestMTU: REQUESTED_MTU });
      await connectedDevice.discoverAllServicesAndCharacteristics();

      const services = await connectedDevice.services();
      if (!services.some((service) => isBoardService(service.uuid))) {
        await connectedDevice.cancelConnection().catch(() => {});
        setConnectingId(null);
        showAlert("Not a Duonamic arena", "This device doesn't offer arena setup. Pick your arena from the list.");
        return;
      }

      setConnectingId(null);
      router.push({
        pathname: "/(app)/wifi-provision",
        params: { deviceId: connectedDevice.id, name: connectedDevice.name ?? "" },
      });
    } catch {
      setConnectingId(null);
      setError("Connection failed. The device might be out of range.");
      showAlert("Connection Error", "Could not connect to the device. Please move closer and try again.");
    }
  };

  return {
    state: { isScanning, isBluetoothOn, devices, error, connectingId },
    actions: { startScan, stopScan, connectToDevice },
  };
}
