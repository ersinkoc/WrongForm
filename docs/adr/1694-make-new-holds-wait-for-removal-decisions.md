# ADR 1694 — Yeni saklama kilidini silme kararına karşı sırala

Durum: Kabul edildi

## Bağlam

Kişisel veri silme ve otomatik saklama işleri, açık saklama kilidini okuduktan sonra yanıtı geri dönüşsüz değiştirir. Okuma ile değişiklik arasında açılan bir kilit fark edilmiyordu. Kilit kaydı form veya yanıt satırını `FOR KEY SHARE` ile kilitler. PostgreSQL'de bununla yalnız `FOR UPDATE` çakışır; `FOR NO KEY UPDATE` çakışmaz.

## Karar

- İki iş de kilidi okumadan önce ilgili satırları `FOR UPDATE` ile kilitler. Sıra her zaman oturum, form ve yanıttır. Katılımcı yazıları önce oturumu, kilit açma önce formu kilitler.
- Satır kilidi yalnız anonimleştirme kararının verildiği kısa işlemde tutulur. Özel dosyalar silinirken form satırı kilitlenmez; her dosyadan önceki denetim sürer.
- İş yürütülemez hâle geldiğinde istek, kuruluş askıda olsa da başarısız olarak işaretlenir.
- Dışa aktarma kaydı yazılamazsa yüklenen arşiv silinir.

## Sonuçlar

Karardan önce açılan kilit yanıtı korur. Karar sırasında açılan kilit bekler ve anonimleştirilmiş yanıta uygulanır. Bekleme süresince aynı forma yeni yanıt kısa süre bekleyebilir. Dosya silinirken açılan kilit, o an silinen tek dosyayı koruyamaz; içerik önceden anonimleştirilmiştir.
