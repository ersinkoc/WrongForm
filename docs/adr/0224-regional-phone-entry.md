# 0224 — Ülke koduyla yerel telefon girişi

Durum: Kabul edildi

## Bağlam

Bir telefon alanı kuruluşun seçtiği ülkelerin yerel numaralarını alabilmeli. Kaydedilen yanıt E.164 dizgesi olarak diğer özelliklerle çalışmalı.

## Karar

- `defaultCountry` ve `countries` alan ayarlarında etkin ülke katkılarından seçilir. Varsayılan ülke verilmezse ilk seçili ülke açılır. Her iki ayar boşken mevcut uluslararası giriş açılır.
- Yerel numara seçilen plana göre değerlendirilir. Tanımlı ulusal arama öneki çıkarılır ve arama kodu eklenir. Ulusal desen ortak bütçeli desen eşleyicisiyle değerlendirilir.
- Etkin planlar panelde ülke adı ve arama koduyla gösterilir. Telefon alanı geçerli E.164 dizgesini saklar. Ortak arama kodunda saklanan dizge arama kodu ve numaradan oluşur.
- `locale-en` başlangıçta Kanada, ABD ve Türkiye biçimlerini getirir. Kaynaklar [NANPA](https://nanpa.com/about), [NANPA örnek numaraları](https://www.nanpa.com/numbering/555-line-numbers) ve [ITU Türkiye numara planı](https://www.itu.int/dms_pub/itu-t/oth/02/02/T02020000D60002PDFE.pdf).
- Yayımlanan sürümün eklenti kilidi kullanılmış ülke kayıtlarının sahibi olan etkin eklentileri içerir. Eksik plan kayıt öncesi yayın denetiminde görünür.

## Sonuçlar

Form sahibi yerel numara girişi açabilir. Çıktı biçimi E.164'tür ve teslimat doğrulaması Faz 3 ile bağlanır.
