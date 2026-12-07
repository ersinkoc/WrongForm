# ADR 0679 — Geçici belge önerisini yanıt düzenleyicisinde incele

Durum: Kabul edildi

## Bağlam

Belge analizinin doğrulanmış alan önerisi gelen kutusunda görünür. Düzenleme yetkisi olan kullanıcı aynı değerleri düzenleyiciye elle girmek zorunda kalır.

## Karar

Geçici öneri açıkça seçildiğinde yanıtın normal düzenleyicisine aktarılır. Düzenleyici aynı ETag’i yükler ve yalnız görünür, etkin, yazılabilir kök alanları doldurur. Öneriler kullanıcı Kaydet’e basana kadar bellekte kalır. Yanıt değişmişse öneri uygulanmaz.

## Sonuçlar

Mevcut düzenleme izni, sunucu doğrulaması, revizyon ve denetim akışı kullanılır. Türetilmiş analiz saklama kararı ADR 0614 kapsamındadır.
