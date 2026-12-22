/**
 * Clamped pan/zoom camera for the 32x20 canyon basin.
 * Never allows panning into raw void outside the basin + 12px margin.
 */
export class BasinCamera {
  readonly mapWidth: number;
  readonly mapHeight: number;
  readonly tileSize = 48;

  viewportW = 1280;
  viewportH = 720;
  zoom = 1;
  minZoom = 0.5;
  tacticalZoom = 1;
  maxZoom = 2.4;
  isOverview = false;
  centerX: number;
  centerY: number;

  shakeX = 0;
  shakeY = 0;

  constructor(mapWidth: number, mapHeight: number) {
    this.mapWidth = mapWidth;
    this.mapHeight = mapHeight;
    this.centerX = mapWidth * 0.47;
    this.centerY = mapHeight * 0.5;
  }

  private recomputeZoomBounds(): void {
    const worldW = this.mapWidth * this.tileSize;
    const worldH = this.mapHeight * this.tileSize;
    const vw = this.viewportW;
    const vh = this.viewportH;
    this.minZoom = Math.max(0.35, Math.min(vw / worldW, vh / worldH));
    this.tacticalZoom = Math.min(
      this.maxZoom,
      Math.max(this.minZoom, Math.max(vw / worldW, (vh / worldH) * 1.18) * 1.12)
    );
  }

  resize(width: number, height: number): void {
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);
    this.recomputeZoomBounds();
    this.zoom = Math.max(
      this.minZoom,
      Math.min(this.maxZoom, this.zoom === 1 ? this.tacticalZoom : this.zoom)
    );
    this.clamp();
  }

  fitTactical(): void {
    this.recomputeZoomBounds();
    this.zoom = this.tacticalZoom;
    this.isOverview = false;
    this.centerX = this.mapWidth * 0.47;
    this.centerY = this.mapHeight * 0.5;
    this.clamp();
  }

  fitToBasin(): void {
    this.recomputeZoomBounds();
    this.zoom = this.minZoom;
    this.isOverview = true;
    this.centerX = this.mapWidth * 0.5;
    this.centerY = this.mapHeight * 0.5;
    this.clamp();
  }

  toggleOverview(): boolean {
    if (this.isOverview) {
      this.fitTactical();
    } else {
      this.fitToBasin();
    }
    return this.isOverview;
  }

  zoomBy(factor: number, screenX: number, screenY: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    this.isOverview = Math.abs(this.zoom - this.minZoom) < 0.04;
    const after = this.screenToWorld(screenX, screenY);
    this.centerX += before.x - after.x;
    this.centerY += before.y - after.y;
    this.clamp();
  }

  panByScreenDelta(dx: number, dy: number): void {
    const pxPerCell = this.tileSize * this.zoom;
    this.centerX -= dx / pxPerCell;
    this.centerY -= dy / pxPerCell;
    this.clamp();
  }

  clamp(): void {
    const pxPerCell = this.tileSize * this.zoom;
    const halfViewW = this.viewportW / 2 / pxPerCell;
    const halfViewH = this.viewportH / 2 / pxPerCell;

    // Zero horizontal void margin at tactical zoom
    const minX = halfViewW;
    const maxX = this.mapWidth - halfViewW;
    if (minX > maxX) {
      this.centerX = this.mapWidth / 2;
    } else {
      this.centerX = Math.max(minX, Math.min(maxX, this.centerX));
    }

    // Allow subtle vertical pan clearance for top HUD bar (54px) & bottom build dock (88px)
    const minY = halfViewH - 54 / pxPerCell;
    const maxY = this.mapHeight - halfViewH + 88 / pxPerCell;
    if (minY > maxY) {
      this.centerY = this.mapHeight / 2;
    } else {
      this.centerY = Math.max(minY, Math.min(maxY, this.centerY));
    }
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const pxPerCell = this.tileSize * this.zoom;
    return {
      x: this.centerX + (sx - this.viewportW / 2) / pxPerCell,
      y: this.centerY + (sy - this.viewportH / 2) / pxPerCell
    };
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    const pxPerCell = this.tileSize * this.zoom;
    return {
      x: this.viewportW / 2 + (wx - this.centerX) * pxPerCell + this.shakeX,
      y: this.viewportH / 2 + (wy - this.centerY) * pxPerCell + this.shakeY
    };
  }
}
