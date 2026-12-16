package dev.example.samplecraft.mixin;

import net.minecraft.world.entity.player.Player;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Player.class)
public abstract class MixinPlayer {
    @Inject(method = "tick", at = org.spongepowered.asm.mixin.injection.At("HEAD"), cancellable = true)
    private void samplecraft$onTick(CallbackInfo ci) {
        if (SampleCraftHooks.shouldFreeze(this)) ci.cancel();
    }
}
