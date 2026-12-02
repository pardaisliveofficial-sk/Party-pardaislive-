declare module 'svgaplayerweb' {
  export class Player {
    constructor(element: string | HTMLElement);
    loops: number;
    clearsAfterStop: boolean;
    fillMode: string;
    setContentMode(mode: 'AspectFit' | 'AspectFill' | 'Fill'): void;
    setVideoItem(videoItem: any): void;
    startAnimation(): void;
    stopAnimation(clear?: boolean): void;
    pauseAnimation(): void;
    clear(): void;
    onFinished(callback: () => void): void;
    onFrame(callback: (frame: number) => void): void;
  }

  export class Parser {
    constructor(element?: string | HTMLElement);
    load(
      url: string,
      success: (videoItem: any) => void,
      failure?: (error: any) => void,
    ): void;
  }

  const SVGA: {
    Player: typeof Player;
    Parser: typeof Parser;
  };
  export default SVGA;
}
