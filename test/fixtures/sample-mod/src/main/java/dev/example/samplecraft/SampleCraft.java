package dev.example.samplecraft;

import net.fabricmc.api.ModInitializer;
import net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback;
import net.fabricmc.fabric.api.event.player.PlayerBlockBreakEvents;
import net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.Item.Properties;

public final class SampleCraft implements ModInitializer {
    public static final Item RUBY = Registry.register(Registries.ITEM, new ResourceLocation("samplecraft", "ruby"), new Item(new Properties()));

    @Override
    public void onInitialize() {
        PayloadTypeRegistry.playC2S().register(SamplePayload.TYPE, SamplePayload.CODEC);
        CommandRegistrationCallback.EVENT.register((dispatcher, registryAccess, environment) -> {
            SampleCommands.register(dispatcher);
        });
        PlayerBlockBreakEvents.AFTER.register((world, player, pos, state, entity) -> {
            SampleCraftEvents.onBlockBreak(player, pos);
        });
    }
}
