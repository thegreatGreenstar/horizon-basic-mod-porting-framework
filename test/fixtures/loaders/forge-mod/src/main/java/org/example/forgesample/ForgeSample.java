package org.example.forgesample;

import net.minecraftforge.event.TickEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.common.Mod;

// Synthetic fixture, not a real mod.
@Mod(ForgeSample.MOD_ID)
public class ForgeSample {
  public static final String MOD_ID = "forgesample";

  @SubscribeEvent
  public void onClientTick(TickEvent.ClientTickEvent event) {
  }
}
