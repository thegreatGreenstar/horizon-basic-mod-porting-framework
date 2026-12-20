fn sky(input: SkyInput) -> vec3<f32> {
  return pow(max(frame.sky_color, vec3<f32>(0.0)), vec3<f32>(2.2));
}
