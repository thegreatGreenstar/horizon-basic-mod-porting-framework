package dev.example.samplecraft.client;

import dev.isxander.yacl3.api.YetAnotherConfigLib;
import net.minecraft.client.gui.screens.Screen;

public final class SampleCraftConfig {
    private static boolean showHud = true;

    public static Screen createScreen(Screen parent) {
        return YetAnotherConfigLib.createBuilder()
            .title("SampleCraft")
            .category(YetAnotherConfigLib.createCategoryBuilder().name("General").build())
            .build()
            .generateScreen(parent);
    }

    public static void openScreen() {
        createScreen(null);
    }

    public static boolean showHud() {
        return showHud;
    }
}
