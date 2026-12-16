package dev.example.samplecraft.mixin;

import net.minecraft.client.gui.Gui;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.Redirect;

@Mixin(Gui.class)
public abstract class MixinHud {
    @Redirect(method = "render", at = org.spongepowered.asm.mixin.injection.At("INVOKE"))
    private void samplecraft$hideVanillaHud() {
        // Fixture mixin target for triage tests.
    }
}
