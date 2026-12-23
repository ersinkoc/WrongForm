# ADR 1675: MCP çağrılarını adıyla kaydet, dışa aktarmayı sıraya al

Durum: Kabul edildi

## Bağlam

`mcp.request` denetim kaydı yalnız anahtarı ve `via: mcp` bilgisini taşıyordu. Bir AI istemcisinin hangi aracı hangi kayıtta çağırdığı görülmüyordu. Ayrıca yanıtları dışa aktaran bir araç yoktu (issue #13).

## Karar

- Denetim kaydı yöntemi, araç adını ve çağrının hedefini içerir. Hedef form, yanıt, görev veya çalışma alanıdır. Hedef yoksa konu kuruluştur.
- Sunucu yalnız bildiği yöntem ve araç adlarını yazar, diğerlerini `unknown` olarak kaydeder. Hedef yalnız kimlik biçimine uyarsa alınır. İstemcinin gönderdiği başka metin kayda girmez, çünkü kişisel veri içerebilir.
- Gövde kayıttan önce okunur. Bozuk veya sınırı aşan gövde de kaydedilir, sonra reddedilir.
- `export_submissions` bir `formId`, `format` ve `idempotencyKey` alır. Güncel `submissions:read` ve `submissions:export` ister. REST ile aynı işlemi, tekrar kaydını ve hız sınırını kullanır.
- Araç yalnız iş kimliğini ve durumunu döndürür. Dosya, isteği yapan anahtarla mevcut REST uçlarından indirilir. Hassas alanlar dosyaya girmez.

## Sonuçlar

- Kayıt çağrı girişimini gösterir. Reddedilen araç çağrıları da kaydolur ve hedef kimliğin var olduğu doğrulanmaz.
- Araç filtre, kolon seçimi veya ek dosya almaz. Bunlar REST ile yapılır.
- Yeni bir araç eklendiğinde adı `services/mcp/audit.ts` listesine de yazılır. Entegrasyon testi eksik adı yakalar.
