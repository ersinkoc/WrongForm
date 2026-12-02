# ADR 0282 — Anthropic model sağlayıcısı

Durum: Kabul edildi

## Bağlam

Claude Messages API'si sistem iletilerini ve araç sonuçlarını kendi mesaj biçiminde taşır. Canlı olayları, kitaplıkta kullanılan toplam token ve araç parçalarına eşlemek gerekir.

## Karar

`ai-anthropic/chat` onaylı `api.anthropic.com` host'u ve tenant'ın şifreli anahtarıyla çalışır. Model uçları bilinen yetenekleri döndürür. Mesaj dönüşümü metin, görsel, araç kullanımı, araç sonucu ve yapılandırılmış çıktı seçeneklerini kapsar. İstemci SSE olaylarını ve tek yanıtı aynı gateway parçalarına çevirir.

## Sonuçlar

Kullanımdaki girdi ve önbellek token'ları kota için toplanır. Çıktı sayacı birikimlidir. Sağlayıcı hatası ve yarıda kapanan akış güvenli hata metniyle bildirilir.

Belgeler: [Claude akış olayları](https://platform.claude.com/docs/en/build-with-claude/streaming), [Claude model listesi](https://platform.claude.com/docs/en/api/typescript/models/list), [Claude yapılandırılmış çıktılar](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).
