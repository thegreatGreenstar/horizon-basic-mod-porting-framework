package dev.example.samplecraft.client;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.fabricmc.fabric.api.client.rendering.v1.HudRenderCallback;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.gui.GuiGraphics;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.systems.RenderSystem;

public final class SampleCraftClient implements ClientModInitializer {
    private static KeyMapping openConfigKey;

    @Override
    public void onInitializeClient() {
        openConfigKey = KeyBindingHelper.registerKeyBinding(new KeyMapping("key.samplecraft.config"));
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (openConfigKey.consumeClick()) {
                SampleCraftConfig.openScreen();
            }
        });
        HudRenderCallback.EVENT.register((GuiGraphics graphics, float tickDelta) -> {
            PoseStack pose = graphics.pose();
            RenderSystem.enableBlend();
            graphics.drawString(SampleCraftClient.class.getName(), 8, 8, 0xFFFFFF);
            pose.popPose();
        });
    }
}
