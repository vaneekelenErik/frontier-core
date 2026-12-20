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
  maxZoom = 2.4;
  centerX: number;
  centerY: number;

  shakeX = 0;
  shakeY = 0;

  constructor(mapWidth: number, mapHeight: number) {
    this.mapWidth = mapWidth;
    this.mapHeight = mapHeight;
    this.centerX = mapWidth / 2;
    this.centerY = mapHeight / 2;
  }

  resize(width: number, height: number): void {
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);
    const worldW = this.mapWidth * this.tileSize;
    const worldH = this.mapHeight * this.tileSize;
    // Leave light breathing room for top/bottom HUD bars
    const fitW = (this.viewportW - 16) / worldW;
    const fitH = (this.viewportH - 110) / worldH;
    this.minZoom = Math.max(0.35, Math.min(fitW, fitH));
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom === 1 ? this.minZoom * 1.02 : this.zoom));
    this.clamp();
  }

  fitToBasin(): void {
    const worldW = this.mapWidth * this.tileSize;
    const worldH = this.mapHeight * this.tileSize;
    const fitW = (this.viewportW - 16) / worldW;
    const fitH = (this.viewportH - 110) / worldH;
    this.minZoom = Math.max(0.35, Math.min(fitW, fitH));
    this.zoom = this.minZoom;
    this.centerX = this.mapWidth / 2;
    this.centerY = this.mapHeight / 2;
    this.clamp();
  }

  zoomBy(factor: number, screenX: number, screenY: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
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
    const marginCells = 12 / pxPerCell;

    const minX = halfViewW - marginCells;
    const maxX = this.mapWidth - halfViewW + marginCells;
    if (minX > maxX) {
      this.centerX = this.mapWidth / 2;
    } else {
      this.centerX = Math.max(minX, Math.min(maxX, this.centerX));
    }

    const minY = halfViewH - marginCells - 28 / pxPerCell;
    const maxY = this.mapHeight - halfViewH + marginCells + 42 / pxPerCell;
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
