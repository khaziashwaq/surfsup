import * as THREE from 'three'

/** Works a picture out on the graphics card, one pixel at a time. */
export class FullQuad {
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  constructor(readonly uniforms: Record<string, THREE.IUniform>, fragmentShader: string, defines: Record<string, number> = {}) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms, fragmentShader, defines, depthTest: false, depthWrite: false,
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      }),
    )
    m.frustumCulled = false
    this.scene.add(m)
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | THREE.WebGL3DRenderTarget, layer = 0) {
    const old = renderer.getRenderTarget()
    renderer.setRenderTarget(target as THREE.WebGLRenderTarget, layer)
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(old)
  }
}
