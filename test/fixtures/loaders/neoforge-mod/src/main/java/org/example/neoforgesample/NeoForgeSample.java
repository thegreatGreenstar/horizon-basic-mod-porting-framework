package org.example.neoforgesample;

import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.event.tick.ServerTickEvent;

// Synthetic fixture, not a real mod.
@Mod(NeoForgeSample.MOD_ID)
public class NeoForgeSample {
  public static final String MOD_ID = "neoforgesample";

  @SubscribeEvent
  public void onServerTick(ServerTickEvent.Post event) {
  }
}
