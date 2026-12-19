function check3MF(data) {
  // 3MF usa ZIP. Limita o total declarado antes de abrir o arquivo no celular.
  const view = new DataView(data);
  let end = view.byteLength - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < minimum || end < 0 || view.getUint16(end + 4, true) !== 0)
    throw new Error('Arquivo 3MF inválido.');
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  let size = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50)
      throw new Error('Arquivo 3MF inválido.');
    size += view.getUint32(cursor + 24, true);
    if (size > 40 * 1024 * 1024) throw new Error('Use uma versão 3MF mais leve.');
    cursor +=
      46 +
      view.getUint16(cursor + 28, true) +
      view.getUint16(cursor + 30, true) +
      view.getUint16(cursor + 32, true);
    if (cursor > end) throw new Error('Arquivo 3MF inválido.');
  }
}

export async function showModel(host, file) {
  const T = await import('../vendor/modelo-3d.js');
  const response = await fetch(file.url, { referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Modelo indisponível.');
  const data = await response.arrayBuffer();
  if (data.byteLength > 8 * 1024 * 1024) throw new Error('Modelo acima do limite de tamanho.');
  const name = file.nome.toLowerCase();
  let model;
  if (name.endsWith('.stl')) {
    const geometry = new T.STLLoader().parse(data);
    if (!geometry.getAttribute('position')?.count) throw new Error('Modelo STL vazio.');
    model = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: '#5E87B8', roughness: 0.72 }));
    model.rotation.x = -Math.PI / 2;
  } else if (name.endsWith('.3mf')) {
    check3MF(data);
    model = new T.ThreeMFLoader().parse(data);
    model.rotation.x = -Math.PI / 2;
  } else {
    throw new Error('Formato 3D indisponível.');
  }
  if (!host.isConnected) {
    disposeModel(model);
    return () => {};
  }
  const bounds = new T.Box3().setFromObject(model);
  const extent = bounds.getSize(new T.Vector3());
  const size = Math.max(extent.x, extent.y, extent.z);
  if (!Number.isFinite(size) || size <= 0) {
    disposeModel(model);
    throw new Error('Modelo sem dimensões válidas.');
  }
  const scene = new T.Scene();
  scene.background = new T.Color('#EEF2F6');
  const stage = new T.Group();
  stage.add(model);
  model.position.sub(bounds.getCenter(new T.Vector3()));
  stage.scale.setScalar(2.7 / size);
  scene.add(stage, new T.HemisphereLight('#FFFFFF', '#5E87B8', 2.2));
  const light = new T.DirectionalLight('#FFFFFF', 2.3);
  light.position.set(4, 6, 3);
  scene.add(light);
  const camera = new T.PerspectiveCamera(43, 1, 0.04, 100);
  camera.position.set(5, 4, 6);
  let renderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: false });
  } catch (error) {
    disposeModel(model);
    throw error;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.setAttribute('aria-label', 'Visualização interativa do modelo');
  host.replaceChildren(renderer.domElement);
  const orbit = new T.OrbitControls(camera, renderer.domElement);
  orbit.enablePan = false;
  orbit.minDistance = 2;
  orbit.maxDistance = 18;
  const render = () => renderer.render(scene, camera);
  orbit.addEventListener('change', render);
  orbit.update();
  const resize = new ResizeObserver(() => {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  });
  resize.observe(host);
  return () => {
    resize.disconnect();
    orbit.dispose();
    disposeModel(model);
    renderer.dispose();
  };
}

function disposeModel(model) {
  model.traverse((node) => {
    node.geometry?.dispose();
    for (const material of [].concat(node.material || [])) {
      for (const val of Object.values(material)) if (val?.isTexture) val.dispose();
      material.dispose();
    }
  });
}
