# ADR 0943 — Dışa aktarım satırının sabit betikle dönüştürülmesi

Durum: Kabul edildi

## Bağlam

Kuruluşlar tek seferlik yanıt dışa aktarımında satırları kendi rapor biçimine dönüştürebilir. Bekleyen işin çıktısı sonraki betik etkinleştirmesinden etkilenmemelidir.

## Karar

İstek, aynı kuruluşun etkin `export` betiğini kimlikle seçer. İş betik kimliğini, sürümünü ve kaynak özetini saklar. Sunucu aynı seçili sütunların anahtar ve hücre dizilerini sınırlandırılmış çalışma ortamına verir. Çıktı aynı uzunlukta JSON dizisidir. Çıktı olağan dosya biçimlendiricisinden geçer.

## Sonuçlar

Seçilemeyen bir betik istek aşamasında reddedilir. Satır dönüşümü başarısız olursa iş sabit hata koduyla kapanır ve kısmi dosya yayımlanmaz. Zamanlanmış işler ile dosya eklerinin içeriği mevcut akışı kullanır.
