# ADR 0368 — Gönderim makbuzunu güvenle tekrar göster

Durum: Kabul edildi

## Bağlam

İstek kaydı tamamlanmış olsa da bağlantı yanıt tarayıcıya ulaşmadan kesilebilir. Tek kullanımlık bağlantı o anda kotasını doldurmuş olabilir.

## Karar

Gönderim isteği dolduran kanıtıyla doğrulanır. `Idempotency-Key` tenant, oturum ve istek özetiyle birlikte mevcut oluşturma makbuzu tablosuna bağlanır. Aynı istek yalnız etkin tenant ve geçerli oturumla 24 saat içinde aynı makbuzu döndürür. Dolmuş bağlantıda yalnız mevcut makbuz okunur. Aynı anahtar farklı içerikle kullanılırsa 409 döner.

Gönderim motoru oturum kilidi dışında çalışır. İkinci işlemde oturum kanıtı, yayın katkıları ve doğrulama girdileri karşılaştırılır. Kayıt, dosya sahipliği, olay ve makbuz birlikte yazılır.

Düzenleme anahtarı kurulumdan türetilen anahtarla tenant, oturum ve yanıt kimliğine bağlanır. Yanıt tablosu yalnız özet ve süreyi saklar. Açık düzenleme anahtarı makbuza yazılmaz ve aynı yetkili istekte yeniden üretilir.

## Sonuçlar

Bağlantı tekrarı ek sıra numarası veya olay üretmez. Ham oturum ve düzenleme anahtarları kalıcı makbuzda yer almaz.
