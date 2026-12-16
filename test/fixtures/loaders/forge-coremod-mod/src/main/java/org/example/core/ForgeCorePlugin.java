package org.example.core;

import cpw.mods.modlauncher.api.ITransformationService;
import org.objectweb.asm.ClassReader;

// Synthetic fixture, not a real mod.
public class ForgeCorePlugin implements ITransformationService {
  public ClassReader reader(byte[] bytes) {
    return new ClassReader(bytes);
  }
}
