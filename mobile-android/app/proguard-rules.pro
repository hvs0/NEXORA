# Keep kotlinx.serialization generated serializers for DTOs.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class com.nexora.mobile.** {
    *** Companion;
}
