# ADR 0512 — Tasarlanmış PDF gövdesinde medya

Durum: Kabul edildi

## Bağlam

Baskı şablonları yayın varlığı, alan görseli, kuruluş logosu, imza ve QR içerebilir. PDF oluşturucu çevrimdışı çalışır.

## Karar

Çağıran, yetkili ve denetlenmiş görsel varlıklarını yanıt bağlamında çözer. HTML yalnız çağıranın verdiği yerel PNG, JPEG, GIF ve WebP varlıklarına bakar. İmza için ayrı çözümleyici ve boş kutu vardır. QR taşıması, ana sistemin kodlayıcısından dört modül sessiz alanlı vektör görüntüsü üretir. `verify` ayrılan URL'yi kullanır; diğer QR'lar WFX dizgesi gerektirir.

## Sonuçlar

Medya HTML'i çevrimdışı PDF provalarında kullanılabilir. Dosya yetkisi ve yayımlanmış şablonla ilişki, belge işi tarafından kurulacaktır.
