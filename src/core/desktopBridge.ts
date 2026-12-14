export interface FileGdbExportLayer {
  name: string;
  crsCode: string | null;
  isNonSpatial?: boolean;
  geojson: any;
}

export interface FileGdbExportRequest {
  gdbBaseName: string;
  datasets: FileGdbExportLayer[];
}

export interface OmniGeoDesktopBridge {
  exportFileGdb: (request: FileGdbExportRequest) => Promise<Uint8Array>;
}

declare global {
  interface Window {
    omniGeoDesktop?: OmniGeoDesktopBridge;
  }
}
