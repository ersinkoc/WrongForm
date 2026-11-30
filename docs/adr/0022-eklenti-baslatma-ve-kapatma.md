# 0022 — Eklenti başlatma ve kapatma

Durum: Kabul edildi

## Bağlam

@oxog/plugin 1.0.3 setup sırasını çözer. `isolate` modunda başarısız sağlayıcının tüketicisini ilk açılışta otomatik atlamaz. Kapanış pakette ters kayıt sırasındadır.

## Karar

WrongForm setup ve onStart öncesinde sağlayıcının ilgili aşamayı tamamlamasını arar. WrongForm, kendi callback'lerini tamamlanan setup sırasına göre başlatır ve ters sırayla kapatır. Tüketici kayıtları temizlenirken sağlayıcı servisleri erişilebilir kalır.

## Sonuçlar

Platform hataları bağımsız eklentilerin açılmasını engellemez. Çekirdek hatasında açılış reddedilir ve hazırlanmış eklentiler kapatılır. Sağlayıcı durumunun ilk açılıştaki kontrolü @oxog/plugin'e eklenmek üzere kaydedildi.
